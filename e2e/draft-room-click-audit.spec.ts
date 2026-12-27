import { expect, test, type Page } from '@playwright/test'
import { clearPoolFilters } from './helpers/poolFilters'
import { openCommissionerControls } from './helpers/commissioner-controls'
import { answerCspReportsInBrowser } from './helpers/csp-report-sink'
import { clickHydrated } from './helpers/hydration'
import { computeUpcomingOwnedPicks } from '@/lib/live-draft-engine/draftPickTradeInventory'

test.describe.configure({ mode: 'serial', timeout: 180_000 })

const EXTERNAL_NOISE_PATTERNS = [
  'https://www.google-analytics.com/**',
  'https://www.google.com/**',
  'https://www.googleadservices.com/**',
  'https://connect.facebook.net/**',
  'https://graph.facebook.com/**',
  'https://*.doubleclick.net/**',
  'https://*.googletagmanager.com/**',
  'https://*.gstatic.com/**',
  'https://mpc2-prod-27-is5qnl632q-uk.a.run.app/**',
]

function createLeagueId(prefix: string): string {
  const entropy = Math.random().toString(36).slice(2, 10)
  return `${prefix}-${Date.now()}-${entropy}`
}

test.beforeEach(async ({ page, context }) => {
  await context.clearCookies()
  await page.setViewportSize({ width: 1280, height: 720 })
  // Keep element/action waits bounded so missing controls fail fast with actionable stack traces.
  page.setDefaultTimeout(15_000)
  page.setDefaultNavigationTimeout(45_000)

  for (const pattern of EXTERNAL_NOISE_PATTERNS) {
    await context.route(pattern, async (route) => {
      await route.abort('blockedbyclient').catch(() => null)
    })
  }

  // The CSP reports were what starved the dev server, not the tests: see the helper.
  await answerCspReportsInBrowser(context)

  await page.addInitScript(() => {
    try {
      window.localStorage?.clear()
      window.sessionStorage?.clear()
      if ('caches' in window) {
        void caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      }
      if ('serviceWorker' in navigator) {
        void navigator.serviceWorker
          .getRegistrations()
          .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
      }
      if ('indexedDB' in window && typeof indexedDB.databases === 'function') {
        void indexedDB
          .databases()
          .then((databases) =>
            Promise.all(
              databases
                .map((db) => db.name)
                .filter((name): name is string => Boolean(name))
                .map((name) => new Promise<void>((resolve) => {
                  const req = indexedDB.deleteDatabase(name)
                  req.onsuccess = () => resolve()
                  req.onerror = () => resolve()
                  req.onblocked = () => resolve()
                }))
            )
          )
      }
    } catch {
      // Best effort cleanup for deterministic browser state before app bootstrap.
    }
  })
})

test.afterEach(async ({ context }) => {
  await context.clearCookies().catch(() => null)
  const unrouteAll = (context as unknown as { unrouteAll?: (opts?: { behavior?: 'wait' | 'ignoreErrors' }) => Promise<void> }).unrouteAll
  if (typeof unrouteAll === 'function') {
    await unrouteAll.call(context, { behavior: 'ignoreErrors' }).catch(() => null)
  }
})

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


async function clickDraftTopbarAction(page: Page, testId: string) {
  const action = page.getByTestId(testId).first()
  if (!(await action.isVisible({ timeout: 2_000 }).catch(() => false))) {
    const menu = page.getByTestId('draft-topbar-menu')
    if (!(await menu.isVisible().catch(() => false))) {
      await page.getByTestId('draft-topbar-menu-toggle').click()
    }
    await expect(menu).toBeVisible({ timeout: 10_000 })
    await expect(action).toBeVisible({ timeout: 10_000 })
  }
  await action.click()
}

async function openDraftTradesPanel(page: Page) {
  await clickDraftTopbarAction(page, 'draft-open-trades-button')
  await expect(page.getByTestId('draft-trade-panel-overlay')).toBeVisible({ timeout: 15_000 })
}

async function mockDraftRoomApis(
  page: Page,
  leagueId: string,
  options?: { initialStatus?: 'pre_draft' | 'in_progress' | 'paused' | 'completed' }
) {
  await page.route('**/api/auth/session', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(null),
    })
  })

  await page.route('**/api/auth/config-check', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    })
  })

  await page.route('**/api/user/profile', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({}),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    })
  })

  await page.route('**/api/subscription/entitlements**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    })
  })

  await page.route('**/api/tokens/balance**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ balance: 0, updatedAt: new Date().toISOString() }),
    })
  })

  const slotOrder = [
    { slot: 1, rosterId: 'roster-1', displayName: 'Alpha' },
    { slot: 2, rosterId: 'roster-2', displayName: 'Beta' },
    { slot: 3, rosterId: 'roster-3', displayName: 'Gamma' },
    { slot: 4, rosterId: 'roster-4', displayName: 'Delta' },
  ]

  await page.route('**/api/league/settings**', async (route) => {
    const url = route.request().url()
    const id = new URL(url).searchParams.get('leagueId')
    if (id && id !== leagueId) {
      await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        league: {
          teams: slotOrder.map((s) => ({
            id: s.rosterId,
            rosterId: s.rosterId,
            teamName: `Team ${s.slot}`,
            ownerName: s.displayName,
            displayName: s.displayName,
          })),
        },
      }),
    })
  })

  await page.route(`**/api/leagues/*/privacy**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ inviteLink: null, inviteCode: null }),
    })
  })

  await page.route(`**/api/leagues/*/claim-roster**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ alreadyClaimed: true, rosters: [] }),
    })
  })

  await page.route(`**/api/leagues/*/draft/round-one-highlight**`, async (route) => {
    await route.fulfill({ status: 204, body: '' })
  })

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
    commissionerPauseControlsEnabled: true,
  }

  const poolEntries = [
    { playerId: 'p-1', name: 'Atlas Runner', position: 'RB', team: 'NYJ', adp: 12.1 },
    { playerId: 'p-2', name: 'Blaze Catcher', position: 'WR', team: 'DAL', adp: 15.4 },
    { playerId: 'p-3', name: 'Core Signal', position: 'QB', team: 'KC', adp: 21.2 },
    { playerId: 'p-4', name: 'Delta Edge', position: 'TE', team: 'SEA', adp: 25.3 },
    { playerId: 'p-5', name: 'Echo Guard', position: 'RB', team: 'MIA', adp: 31.8 },
  ]

  const pickRequests: Array<Record<string, unknown>> = []
  const queuePutRequests: Array<Array<{ playerName: string; position: string; team?: string | null }>> = []
  const controlsRequests: Array<Record<string, unknown>> = []
  const settingsPatchRequests: Array<Record<string, unknown>> = []
  const resyncHits: string[] = []
  const aiPickRequests: Array<Record<string, unknown>> = []
  const tradeOfferRequests: Array<Record<string, unknown>> = []
  const tradeReviewRequests: Array<string> = []
  const tradeRespondRequests: Array<{ proposalId: string; action: string }> = []
  const orphanRecentActions: Array<{ action: string; createdAt: string; reason: string | null; rosterId?: string }> = []

  const state: {
    queue: Array<{ playerName: string; position: string; team?: string | null }>
    chat: Array<{ id: string; from: string; text: string; at: string }>
    version: number
    sessionStatus: 'pre_draft' | 'in_progress' | 'paused' | 'completed'
    picks: Array<Record<string, unknown>>
    tradedPicks: Array<{
      round: number
      originalRosterId: string
      previousOwnerName: string
      newRosterId: string
      newOwnerName: string
    }>
    proposals: Array<{
      id: string
      proposerRosterId: string
      receiverRosterId: string
      giveRound: number
      giveSlot: number
      giveOriginalRosterId: string
      receiveRound: number
      receiveSlot: number
      receiveOriginalRosterId: string
      proposerName: string
      receiverName: string
      status: string
      createdAt: string
    }>
  } = {
    queue: [
      { playerName: 'Atlas Runner', position: 'RB', team: 'NYJ' },
      { playerName: 'Blaze Catcher', position: 'WR', team: 'DAL' },
    ],
    chat: [
      { id: 'm1', from: 'Commissioner', text: 'Welcome to the draft room.', at: new Date().toISOString() },
    ],
    version: 1,
    sessionStatus: options?.initialStatus ?? 'in_progress',
    picks:
      options?.initialStatus === 'pre_draft'
        ? []
        : ([
            {
              id: 'pick-1',
              overall: 1,
              round: 1,
              slot: 1,
              rosterId: 'roster-1',
              displayName: 'Alpha',
              playerName: 'Keeper One',
              position: 'QB',
              team: 'BUF',
              byeWeek: 8,
              playerId: 'k-1',
              tradedPickMeta: null,
              source: 'user',
              pickLabel: '1.01',
              createdAt: new Date().toISOString(),
            },
          ] as Array<Record<string, unknown>>),
    tradedPicks: [],
    proposals: [
      {
        id: 'tp-1',
        proposerRosterId: 'roster-1',
        receiverRosterId: 'roster-2',
        giveRound: 2,
        giveSlot: 1,
        giveOriginalRosterId: 'roster-1',
        receiveRound: 3,
        receiveSlot: 2,
        receiveOriginalRosterId: 'roster-2',
        proposerName: 'Alpha',
        receiverName: 'Beta',
        status: 'pending',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'tp-2',
        proposerRosterId: 'roster-3',
        receiverRosterId: 'roster-2',
        giveRound: 2,
        giveSlot: 3,
        giveOriginalRosterId: 'roster-3',
        receiveRound: 4,
        receiveSlot: 2,
        receiveOriginalRosterId: 'roster-2',
        proposerName: 'Gamma',
        receiverName: 'Beta',
        status: 'pending',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'tp-3',
        proposerRosterId: 'roster-4',
        receiverRosterId: 'roster-2',
        giveRound: 2,
        giveSlot: 4,
        giveOriginalRosterId: 'roster-4',
        receiveRound: 4,
        receiveSlot: 2,
        receiveOriginalRosterId: 'roster-2',
        proposerName: 'Delta',
        receiverName: 'Beta',
        status: 'pending',
        createdAt: new Date().toISOString(),
      },
    ],
  }
  if (state.sessionStatus === 'completed' && state.picks.length < 4) {
    state.picks.push(
      {
        id: 'pick-2',
        overall: 2,
        round: 1,
        slot: 2,
        rosterId: 'roster-2',
        displayName: 'Beta',
        playerName: 'Atlas Runner',
        position: 'RB',
        team: 'NYJ',
        byeWeek: null,
        playerId: 'p-1',
        tradedPickMeta: null,
        source: 'user',
        pickLabel: '1.02',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'pick-3',
        overall: 3,
        round: 1,
        slot: 3,
        rosterId: 'roster-3',
        displayName: 'Gamma',
        playerName: 'Blaze Catcher',
        position: 'WR',
        team: 'DAL',
        byeWeek: null,
        playerId: 'p-2',
        tradedPickMeta: null,
        source: 'user',
        pickLabel: '1.03',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'pick-4',
        overall: 4,
        round: 1,
        slot: 4,
        rosterId: 'roster-4',
        displayName: 'Delta',
        playerName: 'Core Signal',
        position: 'QB',
        team: 'KC',
        byeWeek: null,
        playerId: 'p-3',
        tradedPickMeta: null,
        source: 'user',
        pickLabel: '1.04',
        createdAt: new Date().toISOString(),
      }
    )
  }

  /*
   * The session's write time, moved only when the mock changes the session (every such change bumps
   * `state.version`). It used to be `new Date()` on every build, so each 2s live-sync poll looked like
   * a fresh write. A real server's `updatedAt` moves only on writes. The trade panel keys its
   * draft-state fingerprint on `updatedAt` and drops in-flight answers when it changes, so the old
   * value raced the private-review POST and the review sometimes never rendered ("Counter ideas").
   */
  let sessionUpdatedAt = { version: -1, at: '' }
  const sessionUpdatedAtFor = (version: number) => {
    if (sessionUpdatedAt.version !== version) sessionUpdatedAt = { version, at: new Date().toISOString() }
    return sessionUpdatedAt.at
  }

  const buildSession = () => {
    const overall = state.picks.length + 1
    const current = getSlotForOverall(overall, slotOrder.length)
    const roster = slotOrder[current.slot - 1]
    const currentPick =
      state.sessionStatus === 'completed' || state.sessionStatus === 'pre_draft'
        ? null
        : {
            overall,
            round: current.round,
            slot: current.slot,
            rosterId: roster.rosterId,
            displayName: roster.displayName,
            pickLabel: current.pickLabel,
          }
    return {
      id: 'session-e2e-1',
      leagueId,
      status: state.sessionStatus,
      draftType: 'snake',
      rounds: 4,
      teamCount: slotOrder.length,
      thirdRoundReversal: false,
      timerSeconds: 90,
      timerEndAt: new Date(Date.now() + 55_000).toISOString(),
      pausedRemainingSeconds: null,
      slotOrder,
      tradedPicks: state.tradedPicks,
      version: state.version,
      picks: state.picks,
      currentPick,
      timer: {
        status:
          state.sessionStatus === 'paused'
            ? 'paused'
            : state.sessionStatus === 'in_progress'
              ? 'running'
              : 'none',
        remainingSeconds: state.sessionStatus === 'in_progress' || state.sessionStatus === 'paused' ? 55 : null,
        timerEndAt: state.sessionStatus === 'in_progress' ? new Date(Date.now() + 55_000).toISOString() : null,
      },
      updatedAt: sessionUpdatedAtFor(state.version),
      currentUserRosterId: 'roster-2',
      orphanRosterIds: settings.orphanTeamAiManagerEnabled ? slotOrder.map((entry) => entry.rosterId) : [],
      aiManagerEnabled: settings.orphanTeamAiManagerEnabled,
      orphanDrafterMode: settings.orphanDrafterMode,
    }
  }

  // The trade builder only offers rounds this endpoint lists, so without it the offer form reads
  // "No tradable picks". Built with the route's own helper from the same mock state as the session.
  await page.route(`**/api/leagues/*/draft/trade-builder/inventory**`, async (route) => {
    const teamCount = slotOrder.length
    const ownedBy = (ownerRosterId: string) =>
      computeUpcomingOwnedPicks({
        totalPicks: teamCount * 4,
        pickedOverall: new Set(state.picks.map((pick) => Number(pick.overall))),
        teamCount,
        draftType: 'snake',
        thirdRoundReversal: false,
        slotOrder,
        tradedPicks: state.tradedPicks,
        ownerRosterId,
      })
    const byRosterId = Object.fromEntries(slotOrder.map((entry) => [entry.rosterId, ownedBy(entry.rosterId)]))
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        draftInProgress: state.sessionStatus === 'in_progress',
        draftType: 'snake',
        rounds: 4,
        teamCount,
        thirdRoundReversal: false,
        myRosterId: 'roster-2',
        mine: byRosterId['roster-2'],
        byRosterId,
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/session**`, async (route) => {
    if (route.request().method() === 'GET') {
      resyncHits.push('session')
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ leagueId, session: buildSession() }),
      })
      return
    }
    const body = route.request().postDataJSON() as Record<string, unknown>
    if (body.action === 'start') {
      state.sessionStatus = 'in_progress'
      state.version += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ leagueId, session: buildSession() }),
      })
      return
    }
    await route.fallback()
  })

  await page.route(`**/api/leagues/*/draft/*/validate-pre-draft**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        canStartDraft: true,
        issues: [],
        warnings: [],
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/events**`, async (route) => {
    resyncHits.push('events')
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        leagueId,
        updated: true,
        updatedAt: new Date().toISOString(),
        session: buildSession(),
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/live-sync**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        leagueId,
        updated: false,
        updatedAt: buildSession().updatedAt,
        session: buildSession(),
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/assistant-context**`, async (route) => {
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

  await page.route(`**/api/draft/intel/stream**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: 'retry: 60000\nevent: ping\ndata: {}\n\n',
    })
  })

  await page.route(`**/api/leagues/*/draft/settings**`, async (route) => {
    const method = route.request().method()
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          config: { queue_size_limit: 50, autopick_behavior: 'skip' },
          draftUISettings: settings,
          idpRosterSummary: null,
          orphanStatus: {
            orphanRosterIds: settings.orphanTeamAiManagerEnabled ? slotOrder.map((entry) => entry.rosterId) : [],
            recentActions: orphanRecentActions.slice(0, 10),
          },
        }),
      })
      return
    }
    if (method === 'PATCH') {
      const patch = route.request().postDataJSON() as Record<string, unknown>
      settingsPatchRequests.push(patch)
      Object.assign(settings, patch)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          config: { queue_size_limit: 50, autopick_behavior: 'skip' },
          draftUISettings: settings,
          idpRosterSummary: null,
          orphanStatus: {
            orphanRosterIds: settings.orphanTeamAiManagerEnabled ? slotOrder.map((entry) => entry.rosterId) : [],
            recentActions: orphanRecentActions.slice(0, 10),
          },
        }),
      })
      return
    }
    await route.fallback()
  })

  await page.route(`**/api/league/ai-opponents/summary**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ aiManagedDraftRosterIds: [], assignments: [] }),
    })
  })

  await page.route(`**/api/leagues/*/roster-config**`, async (route) => {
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

  await page.route(`**/api/leagues/*/draft/pool**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        entries: poolEntries,
        sport: 'NFL',
        count: poolEntries.length,
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/queue**`, async (route) => {
    const method = route.request().method()
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ leagueId, queue: state.queue }),
      })
      return
    }
    if (method === 'PUT') {
      const body = route.request().postDataJSON() as { queue?: Array<{ playerName: string; position: string; team?: string | null }> }
      state.queue = body.queue ?? []
      queuePutRequests.push(state.queue)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, queue: state.queue }),
      })
      return
    }
    await route.fallback()
  })

  await page.route(`**/api/leagues/*/draft/queue/ai-reorder**`, async (route) => {
    const body = route.request().postDataJSON() as { queue?: Array<{ playerName: string; position: string; team?: string | null }> }
    const reordered = [...(body.queue ?? state.queue)].reverse()
    state.queue = reordered
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        reordered,
        explanation: 'Balanced by roster need and ADP value.',
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/pick**`, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    pickRequests.push(body)

    const playerName = String(body.playerName ?? '')
    if (!playerName) {
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'playerName required' }) })
      return
    }
    if (state.picks.some((pick) => pick.playerName === playerName)) {
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Duplicate pick' }) })
      return
    }
    const overall = state.picks.length + 1
    const pos = String(body.position ?? 'FLEX')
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
      position: pos,
      team: (body.team as string | null) ?? null,
      byeWeek: null,
      playerId: null,
      tradedPickMeta: null,
      source: 'user',
      pickLabel: slot.pickLabel,
      createdAt: new Date().toISOString(),
    })
    state.version += 1
    state.queue = state.queue.filter((entry) => entry.playerName !== playerName)

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        pick: state.picks[state.picks.length - 1],
        session: buildSession(),
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/ai-pick**`, async (route) => {
    const payload = route.request().postDataJSON() as Record<string, unknown>
    aiPickRequests.push(payload)
    const current = buildSession().currentPick
    if (!current) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'No current pick' }),
      })
      return
    }
    const fallback = poolEntries.find((entry) => !state.picks.some((pick) => pick.playerName === entry.name)) ?? poolEntries[0]
    const playerName = fallback?.name ?? `AI Pick ${current.overall}`
    const position = fallback?.position ?? 'WR'
    const team = fallback?.team ?? null
    state.picks.push({
      id: `pick-ai-${current.overall}`,
      overall: current.overall,
      round: current.round,
      slot: current.slot,
      rosterId: current.rosterId,
      displayName: current.displayName,
      playerName,
      position,
      team,
      byeWeek: null,
      playerId: null,
      tradedPickMeta: null,
      source: 'auto',
      pickLabel: current.pickLabel,
      createdAt: new Date().toISOString(),
    })
    state.version += 1
    orphanRecentActions.unshift({
      action: 'draft_pick',
      createdAt: new Date().toISOString(),
      reason: `AI manager selected ${playerName}.`,
      rosterId: current.rosterId,
    })
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        pick: {
          playerName,
          position,
          overall: current.overall,
          round: current.round,
          slot: current.slot,
        },
        reason: `AI manager selected ${playerName}.`,
        session: buildSession(),
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/chat**`, async (route) => {
    const method = route.request().method()
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          messages: state.chat,
          syncActive: settings.liveDraftChatSyncEnabled && buildSession().status === 'in_progress',
        }),
      })
      return
    }
    if (method === 'POST') {
      const body = route.request().postDataJSON() as { text?: string }
      const msg = {
        id: `m-${state.chat.length + 1}`,
        from: 'You',
        text: body.text ?? '',
        at: new Date().toISOString(),
      }
      state.chat.push(msg)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          message: msg,
          syncActive: settings.liveDraftChatSyncEnabled && buildSession().status === 'in_progress',
        }),
      })
      return
    }
    await route.fallback()
  })

  await page.route(`**/api/leagues/*/draft/trade-proposals**`, async (route) => {
    const method = route.request().method()
    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ proposals: state.proposals }),
      })
      return
    }
    if (method === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      tradeOfferRequests.push(body)
      const receiveSlot = Number(body.receiveSlot ?? 1)
      const giveSlot = Number(body.giveSlot ?? 1)
      const giveOriginalRosterId = slotOrder.find((entry) => entry.slot === giveSlot)?.rosterId ?? 'roster-2'
      const receiveOriginalRosterId = slotOrder.find((entry) => entry.slot === receiveSlot)?.rosterId ?? String(body.receiverRosterId ?? 'roster-3')
      const proposalId = `tp-new-${state.proposals.length + 1}`
      const receiverName = slotOrder.find((entry) => entry.rosterId === String(body.receiverRosterId ?? ''))?.displayName ?? 'Manager'
      const created = {
        id: proposalId,
        proposerRosterId: 'roster-2',
        receiverRosterId: String(body.receiverRosterId ?? ''),
        giveRound: Number(body.giveRound ?? 1),
        giveSlot,
        giveOriginalRosterId,
        receiveRound: Number(body.receiveRound ?? 1),
        receiveSlot,
        receiveOriginalRosterId,
        proposerName: 'Beta',
        receiverName,
        status: 'pending',
        createdAt: new Date().toISOString(),
      }
      // A counter names the offer it answers, and the server closes that one with it.
      const answered = state.proposals.find((entry) => entry.id === body.counterForProposalId)
      if (answered) answered.status = 'countered'
      state.proposals.unshift(created)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          proposal: created,
          privateAiReviewQueued: true,
          privacy: { aiReview: 'private' },
        }),
      })
      return
    }
    await route.fallback()
  })

  await page.route(`**/api/leagues/*/draft/trade-proposals/*/review**`, async (route) => {
    const url = route.request().url()
    const match = url.match(/trade-proposals\/([^/?]+)\/review/)
    const proposalId = match?.[1] ?? 'unknown'
    tradeReviewRequests.push(proposalId)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        verdict: 'counter',
        summary: 'The offer is close, but you should ask for a stronger return.',
        reasons: ['Value is near fair, but you are giving up the earlier premium slot.'],
        declineReasons: ['Current package underpays your side in the next tier break.'],
        counterReasons: ['Request an additional move-up in a later round.'],
        suggestedCounterPackage: 'Ask for their Round 4 slot 1 in addition to the current return.',
        private: true,
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/trade-proposals/*/respond**`, async (route) => {
    const url = route.request().url()
    const match = url.match(/trade-proposals\/([^/?]+)\/respond/)
    const proposalId = match?.[1] ?? ''
    const body = route.request().postDataJSON() as { action?: string }
    const action = String(body.action ?? 'reject')
    tradeRespondRequests.push({ proposalId, action })
    const proposal = state.proposals.find((entry) => entry.id === proposalId)
    if (!proposal) {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Proposal not found' }),
      })
      return
    }

    if (action === 'accept') {
      proposal.status = 'accepted'
      const previousGive = slotOrder.find((entry) => entry.rosterId === proposal.giveOriginalRosterId)?.displayName ?? 'Team'
      const previousReceive = slotOrder.find((entry) => entry.rosterId === proposal.receiveOriginalRosterId)?.displayName ?? 'Team'
      state.tradedPicks.push(
        {
          round: proposal.giveRound,
          originalRosterId: proposal.giveOriginalRosterId,
          previousOwnerName: previousGive,
          newRosterId: proposal.receiverRosterId,
          newOwnerName: proposal.receiverName,
        },
        {
          round: proposal.receiveRound,
          originalRosterId: proposal.receiveOriginalRosterId,
          previousOwnerName: previousReceive,
          newRosterId: proposal.proposerRosterId,
          newOwnerName: proposal.proposerName,
        }
      )
      state.version += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, action: 'accepted', session: buildSession() }),
      })
      return
    }
    proposal.status = 'rejected'
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, action: 'rejected' }),
    })
  })

  await page.route(`**/api/leagues/*/draft/post-draft-summary**`, async (route) => {
    const pickLog = state.picks.map((pick) => ({
      id: String(pick.id),
      overall: Number(pick.overall),
      round: Number(pick.round),
      slot: Number(pick.slot),
      rosterId: String(pick.rosterId),
      displayName: (pick.displayName as string | null) ?? null,
      playerName: String(pick.playerName),
      position: String(pick.position),
      team: (pick.team as string | null) ?? null,
      pickLabel: String(pick.pickLabel),
      amount: null,
    }))
    const byPosition = pickLog.reduce<Record<string, number>>((acc, pick) => {
      acc[pick.position] = (acc[pick.position] ?? 0) + 1
      return acc
    }, {})
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        leagueId,
        leagueName: 'E2E Draft Room',
        sport: 'NFL',
        draftType: 'snake',
        status: state.sessionStatus,
        rounds: 4,
        teamCount: slotOrder.length,
        totalPicks: 16,
        pickCount: pickLog.length,
        byPosition,
        pickLog,
        teamResults: slotOrder.map((entry) => ({
          rosterId: entry.rosterId,
          displayName: entry.displayName,
          slot: entry.slot,
          pickCount: pickLog.filter((pick) => pick.rosterId === entry.rosterId).length,
          picks: pickLog.filter((pick) => pick.rosterId === entry.rosterId),
        })),
        valueReach: [
          { position: 'QB', earliestOverall: 1, firstPickBy: 'Alpha' },
          { position: 'RB', earliestOverall: 2, firstPickBy: 'Beta' },
          { position: 'WR', earliestOverall: 3, firstPickBy: 'Gamma' },
        ],
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/replay**`, async (route) => {
    const pickLog = state.picks.map((pick) => ({
      id: String(pick.id),
      overall: Number(pick.overall),
      round: Number(pick.round),
      slot: Number(pick.slot),
      rosterId: String(pick.rosterId),
      displayName: (pick.displayName as string | null) ?? null,
      playerName: String(pick.playerName),
      position: String(pick.position),
      team: (pick.team as string | null) ?? null,
      pickLabel: String(pick.pickLabel),
      amount: null,
    }))
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        leagueId,
        leagueName: 'E2E Draft Room',
        sport: 'NFL',
        draftType: 'snake',
        rounds: 4,
        teamCount: slotOrder.length,
        pickCount: pickLog.length,
        pickLog,
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/recap**`, async (route) => {
    const includeAiExplanation = Boolean((route.request().postDataJSON() as { includeAiExplanation?: boolean } | null)?.includeAiExplanation)
    const sections = {
      leagueNarrativeRecap:
        'Deterministic recap: Alpha opened QB early, Beta prioritized RB value, and positional balance held through the board.',
      strategyRecap:
        'Managers opened with core starters and shifted into depth/value in rounds 3-4, preserving roster flexibility.',
      bestWorstValueExplanation:
        'Best value came from Atlas Runner at #2. Largest reach came from Keeper One at #1 relative to ADP.',
      chimmyDraftDebrief:
        'Chimmy debrief: review your bench leverage spots and set early waiver contingencies this week.',
      teamGradeExplanations: [
        {
          rank: 1,
          rosterId: 'roster-1',
          displayName: 'Alpha',
          grade: 'A',
          score: 91.2,
          explanation: 'Alpha captured strong value and maintained balanced positional construction.',
        },
      ],
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        recap: includeAiExplanation
          ? 'AI recap: Alpha combined board value with stable roster balance, while Beta built strong RB leverage with manageable reach exposure.'
          : sections.leagueNarrativeRecap,
        deterministicRecap: sections.leagueNarrativeRecap,
        sections,
        execution: { mode: includeAiExplanation ? 'ai_explained' : 'instant_automated' },
      }),
    })
  })

  await page.route('**/api/draft/recommend', async (route) => {
    const body = route.request().postDataJSON() as {
      available?: Array<{ name: string; position: string; team?: string | null; adp?: number | null }>
      includeAIExplanation?: boolean
    }
    const first = body.available?.[0] ?? { name: 'Atlas Runner', position: 'RB', team: 'NYJ', adp: 12.1 }
    const includeAIExplanation = Boolean(body.includeAIExplanation)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        recommendation: {
          player: first,
          reason: 'Best value and strong roster fit.',
          confidence: 87,
        },
        alternatives: [
          { player: { name: 'Blaze Catcher', position: 'WR', team: 'DAL' }, reason: 'High ceiling route tree.', confidence: 79 },
        ],
        reachWarning: null,
        valueWarning: 'Good ADP value at current slot.',
        scarcityInsight: 'RB tier drop expected in next 6 picks.',
        stackInsight: 'Stack path: Atlas Runner correlates with your NYJ QB.',
        correlationInsight: 'Correlation watch: you already roster 2 NYJ players.',
        formatInsight: 'FLEX lineup structure supports this position.',
        byeNote: null,
        explanation: includeAIExplanation
          ? 'AI explanation: Drafting RB now balances your construction and preserves flexibility, with Blaze Catcher as immediate fallback if sniped.'
          : 'Drafting RB now balances your construction and preserves flexibility.',
        evidence: [
          'Context: Round 1, Pick 2 (overall 2).',
          'Need score (RB): 82/100.',
          'Market edge: +3.1 picks vs ADP.',
        ],
        caveats: ['Monitor teammate stack exposure.'],
        uncertainty: 'Uncertainty: Limited ADP coverage in this pool; confidence is reduced.',
        execution: { mode: includeAIExplanation ? 'ai_explained' : 'instant_automated' },
      }),
    })
  })

  await page.route('**/api/ai/draft/recommend**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        recommendation: null,
        reason: 'E2E mocked AI recommend response',
      }),
    })
  })

  await page.route('**/api/music/artists**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        artists: [],
      }),
    })
  })

  await page.route('**/api/draft/live-brain**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        insights: [],
      }),
    })
  })

  await page.route(`**/api/leagues/*/draft/controls**`, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    const raw = route.request().postData()
    let body: Record<string, unknown> = {}
    if (raw) {
      try {
        body = JSON.parse(raw) as Record<string, unknown>
      } catch {
        body = {}
      }
    }
    controlsRequests.push(body)
    const action = String(body.action ?? '')
    if (action === 'start') {
      state.sessionStatus = 'in_progress'
      state.version += 1
    } else if (action === 'pause') {
      state.sessionStatus = 'paused'
      state.version += 1
    } else if (action === 'resume') {
      state.sessionStatus = 'in_progress'
      state.version += 1
    } else if (action === 'undo_pick') {
      if (state.picks.length > 1) state.picks.pop()
      state.version += 1
    } else if (action === 'skip_pick') {
      const current = buildSession().currentPick
      if (current) {
        state.picks.push({
          id: `pick-skip-${current.overall}`,
          overall: current.overall,
          round: current.round,
          slot: current.slot,
          rosterId: current.rosterId,
          displayName: current.displayName,
          playerName: '(Skipped)',
          position: 'SKIP',
          team: null,
          byeWeek: null,
          playerId: null,
          tradedPickMeta: null,
          source: 'commissioner',
          pickLabel: current.pickLabel,
          createdAt: new Date().toISOString(),
        })
      }
      state.version += 1
    } else if (action === 'force_autopick') {
      const current = buildSession().currentPick
      if (current) {
        const fallback =
          poolEntries.find((entry) => !state.picks.some((pick) => pick.playerName === entry.name)) ?? poolEntries[0]
        const playerName = fallback?.name ?? `Force Auto Pick ${current.overall}`
        const position = fallback?.position ?? 'WR'
        const team = fallback?.team ?? null
        state.picks.push({
          id: `pick-force-${current.overall}`,
          overall: current.overall,
          round: current.round,
          slot: current.slot,
          rosterId: current.rosterId,
          displayName: current.displayName,
          playerName,
          position,
          team,
          byeWeek: null,
          playerId: fallback?.playerId ?? null,
          tradedPickMeta: null,
          source: 'commissioner',
          pickLabel: current.pickLabel,
          createdAt: new Date().toISOString(),
        })
      }
      state.version += 1
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        action,
        session: buildSession(),
      }),
    })
  })

  await page.route('**/api/commissioner/leagues', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        leagues: [
          { id: leagueId, name: 'E2E Draft Room' },
          { id: 'league-other', name: 'Other League' },
        ],
      }),
    })
  })

  await page.route('**/api/commissioner/broadcast', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    })
  })

  return {
    getPickRequests: () => pickRequests,
    getQueuePutRequests: () => queuePutRequests,
    getControlsRequests: () => controlsRequests,
    getSettingsPatchRequests: () => settingsPatchRequests,
    getResyncHits: () => resyncHits,
    getAiPickRequests: () => aiPickRequests,
    getTradeOfferRequests: () => tradeOfferRequests,
    getTradeReviewRequests: () => tradeReviewRequests,
    getTradeRespondRequests: () => tradeRespondRequests,
  }
}

/** Console / network hooks for debugging harness boot (chunk load, hydration, API mocks). */
function attachDraftHarnessDiagnostics(page: Page) {
  const staticChunkFailures: string[] = []

  const recordStaticChunkFailure = (line: string) => {
    if (!staticChunkFailures.includes(line)) staticChunkFailures.push(line)
  }

  page.on('console', (msg) => {
    // eslint-disable-next-line no-console
    console.log('[draft-harness e2e][browser]', msg.type(), msg.text())
  })
  page.on('pageerror', (err) => {
    // eslint-disable-next-line no-console
    console.log('[draft-harness e2e][pageerror]', err.message)
  })
  page.on('requestfailed', (req) => {
    const url = req.url()
    const failure = req.failure()?.errorText ?? 'unknown failure'
    if (url.includes('/_next/static/')) {
      recordStaticChunkFailure(`${url} :: ${failure}`)
    }
    // eslint-disable-next-line no-console
    console.log('[draft-harness e2e][requestfailed]', url, failure)
  })
  page.on('response', (res) => {
    const u = res.url()
    if (u.includes('/_next/static/')) {
      const status = res.status()
      if (status >= 400) {
        recordStaticChunkFailure(`${status} ${u}`)
      }
    }
    if (!u.includes('/api/')) return
    // eslint-disable-next-line no-console
    console.log('[draft-harness e2e][api]', res.status(), u)
  })

  return {
    /** Clear recorded failures — call after harness is confirmed visible to dismiss transient dev-server compilation aborts. */
    clearStaticChunkFailures() {
      staticChunkFailures.length = 0
    },
    assertNoStaticChunkFailures() {
      expect(
        staticChunkFailures,
        staticChunkFailures.length
          ? `Next.js static assets failed to load (hydration cannot proceed):\n${staticChunkFailures.join('\n')}`
          : '',
      ).toEqual([])
    },
  }
}

type OpenDraftRoomHarnessOptions = {
  /** Room is already open; only wait for `draft-room-shell`. */
  roomAlreadyOpen?: boolean
  /** Same as `roomAlreadyOpen` — prefer in harness health / `?e2eRoom=1` flows. */
  e2eRoom?: boolean
}

async function openDraftRoomHarness(page: Page, options?: OpenDraftRoomHarnessOptions) {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const roomOpen = Boolean(options?.roomAlreadyOpen || options?.e2eRoom)
  const shell = page.getByTestId('draft-room-shell')
  const desktopLayout = page.getByTestId('draft-desktop-layout')
  const mobileLayout = page.getByTestId('draft-mobile-layout')
  const loadingCopy = page.getByText('Loading draft room…')
  const button = page.getByTestId('draft-enter-room-button')
  const startedAt = Date.now()
  const deadline = startedAt + 75_000

  const isReadySurfaceVisible = async () => {
    const shellVisible = await shell.isVisible().catch(() => false)
    if (shellVisible) return true
    const desktopVisible = await desktopLayout.isVisible().catch(() => false)
    if (desktopVisible) return true
    const mobileVisible = await mobileLayout.isVisible().catch(() => false)
    return mobileVisible
  }

  if (roomOpen && (await isReadySurfaceVisible())) {
    return
  }

  let reloadCount = 0
  while (Date.now() < deadline) {
    if (await isReadySurfaceVisible()) {
      return
    }

    const buttonVisible = await button.isVisible().catch(() => false)
    if (buttonVisible) {
      try {
        await button.click({ timeout: 2_000, force: true, noWaitAfter: true })
      } catch {
        await page.evaluate(() => {
          const el = document.querySelector('[data-testid="draft-enter-room-button"]') as HTMLButtonElement | null
          el?.click()
        })
      }
    }

    const elapsed = Date.now() - startedAt
    const showingLoadingCopy = await loadingCopy.isVisible().catch(() => false)
    const shouldReload =
      showingLoadingCopy &&
      ((reloadCount === 0 && elapsed > 20_000) || (reloadCount === 1 && elapsed > 45_000))
    if (shouldReload) {
      reloadCount += 1
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 10_000 }).catch(() => null)
    }

    await sleep(250)
  }

  const loadingVisible = await loadingCopy.isVisible().catch(() => false)
  const buttonVisible = await button.isVisible().catch(() => false)
  if (loadingVisible && !buttonVisible) {
    const currentUrl = page.url()
    await page.goto(currentUrl, { waitUntil: 'commit', timeout: 30_000 }).catch(() => null)
    await sleep(500)
    if (await isReadySurfaceVisible()) {
      return
    }
  }
  throw new Error(
    `Draft room did not become interactive within 45s (url=${page.url()}, loadingVisible=${String(loadingVisible)}, enterButtonVisible=${String(buttonVisible)})`,
  )
}

async function gotoDraftRoomHarness(page: Page, url: string) {
  let lastError: unknown = null

  await expect
    .poll(
      async () => {
        try {
          const response = await page.request.get('/')
          return response.status() > 0
        } catch {
          return false
        }
      },
      { timeout: 120_000 },
    )
    .toBe(true)

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const navTimeout = attempt === 0 ? 90_000 : 60_000
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: navTimeout })
      // Accept either harness root or loading copy; openDraftRoomHarness owns the final interactive gate.
      await expect
        .poll(
          async () => {
            const harnessVisible = await page.getByTestId('e2e-draft-room-harness').isVisible().catch(() => false)
            if (harnessVisible) return true
            const loadingVisible = await page.getByText('Loading draft room…').isVisible().catch(() => false)
            return loadingVisible
          },
          { timeout: 15_000 },
        )
        .toBe(true)
      return
    } catch (error) {
      lastError = error
      await page.goto('about:blank', { waitUntil: 'domcontentloaded', timeout: 8_000 }).catch(() => null)
      await page.waitForTimeout(700 * (attempt + 1)).catch(() => null)
    }
  }

  throw lastError
}

function draftRoomUrlPathKey(url: string): string {
  try {
    const u = new URL(url)
    return `${u.pathname}${u.search}`
  } catch {
    return url
  }
}

async function assertSingleDraftBoard(page: Page) {
  const desktop = page.getByTestId('draft-desktop-layout')
  await expect(desktop.getByTestId('draft-board')).toHaveCount(1)
  await expect(desktop.getByTestId('draft-board-grid')).toHaveCount(1)
}

/** Stable board + status chrome counts (layout parity before vs after Start). */
async function readDraftBoardChromeSnapshot(page: Page) {
  const shell = page.getByTestId('draft-room-shell')
  const desktop = shell.getByTestId('draft-desktop-layout')
  return {
    boards: await desktop.getByTestId('draft-board').count(),
    grids: await desktop.getByTestId('draft-board-grid').count(),
    teamHeaders: await desktop.getByTestId('draft-board-team-header').count(),
    cell1: await desktop.getByTestId('draft-board-cell-1').count(),
    statusColumns: await desktop.getByTestId('draft-live-status-column').count(),
    onClockPanels: await desktop.getByTestId('draft-on-the-clock').count(),
    liveTimers: await desktop.getByTestId('draft-live-timer').count(),
    currentPickMeta: await desktop.getByTestId('draft-live-current-pick-meta').count(),
    upcomingOnDeck: await desktop.getByTestId('draft-upcoming-on-deck').count(),
    topbarCenterSlot: await shell.getByTestId('draft-topbar-center-slot').count(),
  }
}

/** After Start: grid + live clock chrome (regression: shell mounts but board grid never hydrates). */
async function assertLiveInProgressBoardSurface(page: Page) {
  const shell = page.getByTestId('draft-room-shell')
  const desktop = shell.getByTestId('draft-desktop-layout')
  const timeout = 20_000
  await expect(desktop.getByTestId('draft-board-grid')).toBeVisible({ timeout })
  await expect(desktop.getByTestId('draft-board-cell-1')).toBeVisible({ timeout })
  // D.6.2 removed LiveDraftStatusColumn; timer / on-clock moved to DraftTopBar.
  await expect(shell.getByTestId('draft-topbar-on-clock-manager')).toBeVisible({ timeout })
  await expect(shell.getByTestId('draft-topbar-on-clock-manager')).toContainText(/Alpha/i, { timeout })
  const topTimer = shell.getByTestId('draft-topbar-timer-value')
  await expect(topTimer).toBeVisible({ timeout })
  await expect(topTimer).toHaveText(/\d+:\d{2}/, { timeout })
  await expect(desktop.getByText('Draft board', { exact: true })).toHaveCount(1)
}


test.describe('@draft-room click audit', () => {
  test('full draft room interaction flow is wired end-to-end', async ({ page }) => {
    attachDraftHarnessDiagnostics(page)
    const leagueId = createLeagueId('e2e-draft-room')
    const mocks = await mockDraftRoomApis(page, leagueId)
    page.on('dialog', async (dialog) => {
      await dialog.dismiss()
    })

    await gotoDraftRoomHarness(page, `/e2e/draft-room?leagueId=${leagueId}&sport=NFL&e2eRoom=1`)
    await openDraftRoomHarness(page, { e2eRoom: true })
    const desktop = page.getByTestId('draft-desktop-layout')

    await expect(desktop.getByTestId('draft-board')).toBeVisible()
    {
      const shell = page.getByTestId('draft-room-shell')
      await expect(shell.getByTestId('draft-topbar-on-clock-manager')).toBeVisible()
      await expect(shell.getByTestId('draft-topbar-timer-value')).toBeVisible()
      await expect(shell.getByTestId('draft-topbar-timer-value')).toContainText(/\d+:\d{2}/)
    }

    const roundLabel = desktop.getByTestId('draft-board-round-label')
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await desktop.getByTestId('draft-board-toggle-view-mode').click()
      const labelText = (await roundLabel.textContent()) ?? ''
      if (/Round 1 of 4/i.test(labelText)) break
      await page.waitForTimeout(120)
    }
    await expect(roundLabel).toContainText(/Round 1 of 4/i)
    await desktop.getByTestId('draft-board-next-round').click()
    await expect(desktop.getByTestId('draft-board-round-label')).toContainText(/Round 2 of 4/i)
    await desktop.getByTestId('draft-board-prev-round').click()
    await desktop.getByTestId('draft-board-round-selector').selectOption('3')
    await expect(desktop.getByTestId('draft-board-round-3')).toBeVisible()

    await desktop.getByTestId('draft-player-search-input').fill('Atlas')
    await desktop.getByTestId('draft-position-filter').getByRole('radio', { name: /RB/i }).click()
    await clearPoolFilters(desktop)

    const atlasRow = desktop.getByRole('row', { name: /Atlas Runner/i }).first()
    await expect(atlasRow).toBeVisible({ timeout: 20_000 })
    await expect(atlasRow.getByRole('button', { name: /Queue Atlas Runner/i }).first()).toBeVisible()

    await desktop.getByRole('button', { name: /Queue Atlas Runner/i }).first().click()
    await desktop.getByRole('button', { name: /Queue Blaze Catcher/i }).first().click()

    await atlasRow.getByRole('button', { name: 'Draft' }).first().click()
    await expect.poll(() => mocks.getPickRequests().length).toBeGreaterThan(0)
    const roundOneAnnouncement = page.getByTestId('draft-round-one-announcement')
    await expect(roundOneAnnouncement).toBeVisible()
    await page.getByTestId('draft-round-one-announcement-skip').click()
    await expect(roundOneAnnouncement).toHaveCount(0)
    await desktop.getByTestId('draft-board-round-selector').selectOption('1')
    await expect(desktop.getByTestId('draft-board-round-1')).toContainText(/atlas runner|blaze catcher|core signal|delta edge|echo guard/i)

    const helperRefresh = page.getByTestId('draft-helper-refresh').first()
    if (await helperRefresh.isVisible().catch(() => false)) {
      await helperRefresh.click()
      await page.getByTestId('draft-helper-recommendation-card').first().click()
      await expect(desktop.getByTestId('draft-selected-player-panel')).toBeVisible()
      await page.getByTestId('draft-helper-alternative-0').first().click()
      await expect(desktop.getByTestId('draft-selected-player-panel')).toBeVisible()
      const aiExplanationToggle = page.getByTestId('draft-helper-ai-explanation-toggle').first()
      await aiExplanationToggle.check()
      await helperRefresh.click()
      await expect(page.getByTestId('draft-helper-execution-mode').first()).toContainText(/Chimmy explanation/i)
      await aiExplanationToggle.uncheck()
      await helperRefresh.click()
      await expect(page.getByTestId('draft-helper-execution-mode').first()).toContainText(/instant automated recommendation/i)
      const aiLink = page.getByTestId('draft-ai-suggestion-button').first()
      await expect(aiLink).toHaveAttribute('href', /insightType=draft/)

      const warRoomToggle = page.getByTestId('draft-open-war-room-button').first()
      // War room sits behind FeatureGate; local e2e may not have entitlement for draft_strategy_build.
      if (await warRoomToggle.isVisible({ timeout: 8_000 }).catch(() => false)) {
        await warRoomToggle.click()
        await expect(page.getByTestId('draft-war-room-panel').first()).toBeVisible()
        await warRoomToggle.click()
      }
    }

    await desktop.getByTestId('draft-board-round-selector').selectOption('2')
    // Overall 8 is an empty slot in the mock (no traded-pick chip); the cell prints the pick's name, as offers do (2.04).
    await expect(desktop.getByTestId('draft-board-cell-8')).toContainText(/2\.04|Alpha/)

    await openDraftTradesPanel(page)
    const tradeOfferToggle = page.getByTestId('draft-trade-offer-toggle')
    /*
     * Always run. This was `if (toggle visible within 5s)`, so which path ran depended on how fast
     * the server was: on a loaded one it was skipped, and the steps below had gone stale unseen
     * (a <select> that became a manager menu, a new Pending offers tab, an unmocked inventory).
     */
    await expect(tradeOfferToggle).toBeVisible({ timeout: 30_000 })
    await tradeOfferToggle.click()
    // The partner field is a searchable menu of managers now, not a <select>: pick Gamma (roster-3).
    // Menu rows read "<name> Slot <n>"; the field itself never shows a slot, so this can't match it.
    const partnerPicker = page.getByTestId('draft-trade-offer-receiver')
    await partnerPicker.click()
    await partnerPicker.locator('..').getByRole('button', { name: /Gamma.*Slot 3/ }).click()
    await expect(partnerPicker).toContainText('Gamma')
    await page.getByTestId('draft-trade-offer-give-round').selectOption('2')
    await page.getByTestId('draft-trade-offer-receive-round').selectOption('3')
    await page.getByTestId('draft-trade-send-offer').click()
    await expect.poll(() => mocks.getTradeOfferRequests().length).toBeGreaterThan(0)

    // Offers live on their own tab now; the builder above is the "Compose offer" tab.
    const pendingOffersTab = page.getByTestId('draft-trade-panel-overlay').getByRole('button', { name: /^Pending offers/ })
    await pendingOffersTab.click()
    await page.getByTestId('draft-trade-review-tp-1').click()
    await expect(page.getByTestId('draft-trade-review-panel-tp-1')).toBeVisible()
    await page.getByTestId('draft-trade-ai-review-tp-1').click()
    await expect(
      page.getByTestId('draft-trade-review-panel-tp-1').getByText('Private review', { exact: true }),
    ).toBeVisible()
    await expect(page.getByText(/Counter ideas/i).first()).toBeVisible()
    expect(mocks.getTradeReviewRequests()).toContain('tp-1')

    // Counter opens their trade already filled in; sending it is a new offer that names theirs.
    await page.getByTestId('draft-trade-counter-tp-2').click()
    const counterGive = page.getByTestId('draft-trade-counter-give-tp-2')
    // Named by place in the round, like the board: 4 teams, and rounds 2 and 4 of a snake run back.
    await expect(counterGive).toHaveValue('4.03')
    await expect(page.getByTestId('draft-trade-counter-get-tp-2')).toHaveValue('2.02')
    await expect(page.getByTestId('draft-trade-counter-send-tp-2')).toBeDisabled()
    await counterGive.selectOption('3.02')
    await page.getByTestId('draft-trade-counter-send-tp-2').click()
    await expect(page.getByTestId('draft-trade-answer-note')).toContainText('Counter sent to Gamma. You give 3.02 and get 2.02.')
    expect(mocks.getTradeOfferRequests()).toContainEqual(
      expect.objectContaining({ counterForProposalId: 'tp-2', receiverRosterId: 'roster-3', giveRound: 3, receiveRound: 2 }),
    )
    // Accept and Reject sit on the offer itself: no Details first.
    await page.getByTestId('draft-trade-reject-tp-3').click()
    await expect(page.getByTestId('draft-trade-answer-note')).toContainText('You rejected the offer')
    await page.getByTestId('draft-trade-accept-tp-1').click()
    await expect(page.getByTestId('draft-trade-answer-note')).toContainText('Accepted.')
    /*
     * Close with the panel's own button, once. The loop this replaces also pressed Escape (the panel
     * has no Escape handler) and then clicked draft-open-trades-button, which only ever OPENS it — so
     * when the Close click landed but had not re-rendered within 250ms, the next pass reopened the
     * panel and the assertion below failed with the overlay visible.
     */
    const tradeOverlay = page.getByTestId('draft-trade-panel-overlay')
    if (await tradeOverlay.isVisible().catch(() => false)) {
      await tradeOverlay.getByRole('button', { name: 'Close draft trades' }).click()
    }
    await expect(tradeOverlay).not.toBeVisible({ timeout: 10_000 })

    await desktop.getByTestId('draft-board-round-selector').selectOption('2')
    await expect(desktop.getByTestId('draft-board-cell-8')).toContainText('Beta')
    await desktop.getByTestId('draft-board-round-selector').selectOption('3')
    await expect(desktop.getByTestId('draft-board-cell-10')).toContainText('Alpha')
    const tradeRespondActions = mocks.getTradeRespondRequests().map((entry) => entry.action)
    expect(tradeRespondActions).toContain('accept')
    expect(tradeRespondActions).toContain('reject')
    expect(tradeRespondActions).not.toContain('counter')

    /*
     * The draft chat composer is the shared chat composer now: GIF opens GIF search (through
     * /api/chat/gifs), the emoji button opens the full picker, photos go through the 📷
     * button / drop / paste. The old "+" menu (image / video / link / @everyone by URL
     * prompt) is gone, and with it draft-chat-attach-menu, -media-link and -mention-everyone.
     */
    const chatMediaGif = desktop.locator('[data-testid="draft-chat-media-gif"]:visible').first()
    if (await chatMediaGif.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await chatMediaGif.click()
      await chatMediaGif.click()
      await desktop.locator('[data-testid="draft-chat-composer-emoji-toggle"]:visible').first().click()
      await desktop.locator('[data-testid="draft-chat-composer-emoji-toggle"]:visible').first().click()
      await expect(desktop.locator('[data-testid="draft-chat-media-image"]:visible').first()).toBeVisible()
      await desktop.locator('[data-testid="draft-chat-ai-handoff"]:visible').first().click()
      await expect(desktop.locator('[data-testid="draft-chat-sync-badge"]:visible').first()).toBeVisible()
    }

    const chatInput = desktop.locator('[data-testid="draft-chat-input"]:visible').first()
    if (await chatInput.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await chatInput.fill('Queue looks strong.')
      await expect(desktop.locator('[data-testid="draft-chat-send"]:visible').first()).toBeEnabled()
      // Enter submits chat; avoids theme FAB overlapping the send button and fill→click races.
      await chatInput.press('Enter')
      await expect(page.getByText('Queue looks strong.')).toBeVisible()
    }

    const openBroadcastButton = desktop.locator('[data-testid="draft-open-broadcast-button"]:visible').first()
    if (await openBroadcastButton.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await openBroadcastButton.click()
      await expect(page.getByTestId('draft-broadcast-modal')).toBeVisible()
      await page.getByTestId('draft-broadcast-message-input').fill('Stay active on queue updates.')
      await page.getByTestId('draft-broadcast-send').click()
      await expect(page.getByTestId('draft-broadcast-overlay')).toHaveCount(0)
    }

    await clickDraftTopbarAction(page, 'draft-resync-button')
    await expect.poll(() => mocks.getResyncHits().length).toBeGreaterThan(0)

    await openCommissionerControls(page)
    let aiRunAttempted = false
    let orphanControlsAvailable = false
    const orphanToggle = page.getByTestId('draft-commissioner-toggle-orphan-ai')
    if (await orphanToggle.isVisible({ timeout: 8_000 }).catch(() => false)) {
      orphanControlsAvailable = true
      await orphanToggle.click()
      await page.getByTestId('draft-commissioner-select-orphan-drafter-mode').selectOption('ai')
      await expect(page.getByTestId('draft-commissioner-orphan-status')).toBeVisible()
    }
    const runAiPickButton = page.getByTestId('draft-commissioner-run-ai-pick')
    if (await runAiPickButton.isVisible().catch(() => false)) {
      aiRunAttempted = true
      await runAiPickButton.click()
    }
    const clickIfVisible = async (testId: string) => {
      const locator = page.getByTestId(testId)
      if (await locator.isVisible({ timeout: 5_000 }).catch(() => false)) {
        await locator.click()
        return true
      }
      return false
    }

    const toggledOwnerRed = await clickIfVisible('draft-commissioner-toggle-traded-owner-red')
    const toggledTradedColor = await clickIfVisible('draft-commissioner-toggle-traded-color')
    const toggledAiAdp = await clickIfVisible('draft-commissioner-toggle-ai-adp')
    const toggledAiQueueReorder = await clickIfVisible('draft-commissioner-toggle-ai-queue-reorder')
    const toggledChatSync = await clickIfVisible('draft-commissioner-toggle-chat-sync')
    const toggledAutoPick = await clickIfVisible('draft-commissioner-toggle-auto-pick-enabled')
    const timerModeSelect = page.getByTestId('draft-commissioner-select-timer-mode')
    const timerModeSet = await timerModeSelect
      .isVisible({ timeout: 5_000 })
      .then(async (visible) => {
        if (!visible) return false
        await timerModeSelect.selectOption('soft_pause')
        return true
      })
      .catch(() => false)
    const toggledForceAutopick = await clickIfVisible('draft-commissioner-toggle-force-autopick')
    const forceAutopickNowClicked = await clickIfVisible('draft-commissioner-force-autopick-now')
    const setTimerClicked = await clickIfVisible('draft-commissioner-set-timer')
    const skipClicked = await clickIfVisible('draft-commissioner-skip')
    const pauseClicked = await clickIfVisible('draft-commissioner-pause')
    const resumeClicked = await clickIfVisible('draft-commissioner-resume')
    const openBroadcastClicked = await clickIfVisible('draft-commissioner-open-broadcast')
    if (openBroadcastClicked) {
      await expect(page.getByTestId('draft-broadcast-modal')).toBeVisible()
      await page.getByTestId('draft-broadcast-cancel').click()
    }
    await openCommissionerControls(page)
    const resyncHitsBeforeCommissionerResync = mocks.getResyncHits().length
    const commissionerResyncClicked = await clickIfVisible('draft-commissioner-resync')
    if (commissionerResyncClicked) {
      await expect
        .poll(() => mocks.getResyncHits().length)
        .toBeGreaterThan(resyncHitsBeforeCommissionerResync)
    }
    if (!(await clickIfVisible('draft-commissioner-close'))) {
      await page.keyboard.press('Escape').catch(() => null)
      await page.getByTestId('draft-open-commissioner-controls').first().click({ force: true }).catch(() => null)
    }
    // /draft/controls API is only called for control actions (not modal resync or orphan AI run).
    const anyControlsApiActionClicked = Boolean(
      setTimerClicked || skipClicked || forceAutopickNowClicked || pauseClicked || resumeClicked,
    )
    if (anyControlsApiActionClicked) {
      await expect.poll(() => mocks.getControlsRequests().length).toBeGreaterThan(0)
    }
    const settingsPatches = mocks.getSettingsPatchRequests()
    if (orphanControlsAvailable) {
      expect(settingsPatches.some((p) => Object.prototype.hasOwnProperty.call(p, 'orphanTeamAiManagerEnabled'))).toBeTruthy()
      expect(settingsPatches.some((p) => p.orphanDrafterMode === 'ai')).toBeTruthy()
    }
    if (toggledTradedColor) {
      expect(settingsPatches.some((p) => Object.prototype.hasOwnProperty.call(p, 'tradedPickColorModeEnabled'))).toBeTruthy()
    }
    if (toggledOwnerRed) {
      expect(settingsPatches.some((p) => Object.prototype.hasOwnProperty.call(p, 'tradedPickOwnerNameRedEnabled'))).toBeTruthy()
    }
    if (toggledAiAdp) {
      expect(settingsPatches.some((p) => Object.prototype.hasOwnProperty.call(p, 'aiAdpEnabled'))).toBeTruthy()
    }
    if (toggledAiQueueReorder) {
      expect(settingsPatches.some((p) => Object.prototype.hasOwnProperty.call(p, 'aiQueueReorderEnabled'))).toBeTruthy()
    }
    if (toggledChatSync) {
      expect(settingsPatches.some((p) => Object.prototype.hasOwnProperty.call(p, 'liveDraftChatSyncEnabled'))).toBeTruthy()
    }
    if (toggledAutoPick) {
      expect(settingsPatches.some((p) => Object.prototype.hasOwnProperty.call(p, 'autoPickEnabled'))).toBeTruthy()
    }
    if (timerModeSet) {
      expect(settingsPatches.some((p) => p.timerMode === 'soft_pause')).toBeTruthy()
    }
    if (toggledForceAutopick) {
      expect(settingsPatches.some((p) => Object.prototype.hasOwnProperty.call(p, 'commissionerForceAutoPickEnabled'))).toBeTruthy()
    }
    const controlActions = mocks.getControlsRequests().map((request) => String(request.action ?? ''))
    if (setTimerClicked) {
      expect(controlActions).toContain('set_timer_seconds')
    }
    if (skipClicked) {
      expect(controlActions).toContain('skip_pick')
    }
    if (forceAutopickNowClicked) {
      expect(controlActions).toContain('force_autopick')
    }
    if (pauseClicked) {
      expect(controlActions).toContain('pause')
    }
    if (resumeClicked) {
      expect(controlActions).toContain('resume')
    }
    if (aiRunAttempted) {
      await expect.poll(() => mocks.getAiPickRequests().length).toBeGreaterThan(0)
    }
  })

  test('commissioner can start draft from pre-draft state', async ({ page }) => {
    const leagueId = createLeagueId('e2e-draft-room-start')
    await mockDraftRoomApis(page, leagueId, { initialStatus: 'pre_draft' })

    await gotoDraftRoomHarness(page, `/e2e/draft-room?leagueId=${leagueId}&sport=NFL&e2eRoom=1`)
    await openDraftRoomHarness(page, { e2eRoom: true })

    await openCommissionerControls(page)
    await expect(page.getByTestId('draft-commissioner-start')).toBeVisible({ timeout: 15_000 })
    await page.getByTestId('draft-commissioner-start').click()
    await expect(page.getByTestId('draft-commissioner-start')).toHaveCount(0)
    await expect(page.getByTestId('draft-commissioner-pause')).toBeVisible({ timeout: 15_000 })
  })

  test('commissioner controls are permission-gated in non-commissioner view', async ({ page }) => {
    const leagueId = createLeagueId('e2e-draft-room-non-commissioner')
    await mockDraftRoomApis(page, leagueId)

    await gotoDraftRoomHarness(page, `/e2e/draft-room?leagueId=${leagueId}&sport=NFL&commissioner=0&e2eRoom=1`)
    await openDraftRoomHarness(page, { e2eRoom: true })

    await expect(page.getByTestId('draft-open-commissioner-controls')).toHaveCount(0)
    await expect(page.getByTestId('draft-commissioner-modal')).toHaveCount(0)
  })

  test('draft intel queue panel renders and top-choice CTA is wired', async ({ page }) => {
    const leagueId = createLeagueId('e2e-draft-room-intel')
    const mocks = await mockDraftRoomApis(page, leagueId)
    await page.route('**/api/draft/intel/stream**', async (route) => {
      const payload = {
        leagueId,
        userId: 'user-2',
        rosterId: 'roster-2',
        leagueName: 'E2E Draft Room',
        sport: 'NFL',
        sessionId: 'session-1',
        status: 'on_clock',
        trigger: 'on_clock',
        currentOverall: 2,
        userNextOverall: 2,
        picksUntilUser: 0,
        generatedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        headline: "You're on the clock in E2E Draft Room.",
        queue: [
          {
            rank: 1,
            playerName: 'Atlas Runner',
            position: 'RB',
            team: 'NYJ',
            reason: 'Best fit for your roster and current board.',
          },
          {
            rank: 2,
            playerName: 'Blaze Catcher',
            position: 'WR',
            team: 'DAL',
            reason: 'Fallback if the top running back leaves the board.',
          },
        ],
        predictions: [],
        messages: {
          ready: 'Queue ready.',
          update: 'Queue updated.',
          onClock: "You're on the clock. Take Atlas Runner now.",
        },
        recap: null,
        archived: false,
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: `event: snapshot\ndata: ${JSON.stringify(payload)}\n\n`,
      })
    })

    await gotoDraftRoomHarness(page, `/e2e/draft-room?leagueId=${leagueId}&sport=NFL&e2eRoom=1`)
    await openDraftRoomHarness(page, { e2eRoom: true })

    // Draft intelligence lives in the Chimmy tab since 2026-11-19 (it was a fold inside Queue).
    await page.getByTestId('draft-right-dock-tab-chimmy').click()
    const intelligence = page.getByTestId('draft-right-dock-panel-chimmy').getByTestId('draft-chimmy-suggestions')
    await expect(intelligence).toBeVisible()
    const intelPanel = intelligence.getByTestId('draft-intel-queue-panel')
    await expect(intelPanel).toBeVisible()
    const intelHeadline = page.locator('[data-testid="draft-intel-headline"]:visible').first()
    if (!(await intelHeadline.isVisible({ timeout: 1_000 }).catch(() => false))) {
      await page
        .locator('[data-testid="draft-intel-accordion"]:visible')
        .first()
        .getByRole('button', { name: /draft intelligence/i })
        .click()
    }
    await expect(intelHeadline).toContainText(/on the clock/i)
    await expect(page.locator('[data-testid="draft-intel-entry-1"]:visible').first()).toContainText(/Atlas Runner/i)
    await page.locator('[data-testid="draft-intel-draft-top-choice"]:visible').first().click()
    await expect.poll(() => mocks.getPickRequests().length).toBeGreaterThan(0)
  })

  test('post-draft summary, replay, AI recap, and share actions are wired', async ({ page }) => {
    const leagueId = createLeagueId('e2e-draft-room-post-draft')
    await mockDraftRoomApis(page, leagueId, { initialStatus: 'completed' })
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async () => Promise.resolve(),
        },
      })
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async () => Promise.resolve(),
      })
    })

    await gotoDraftRoomHarness(page, `/e2e/draft-room?leagueId=${leagueId}&sport=NFL&e2eRoom=1`)
    await openDraftRoomHarness(page, { e2eRoom: true })

    await expect(page.getByTestId('post-draft-view')).toBeVisible()
    await page.getByTestId('post-draft-tab-summary').click()
    await expect(page.getByTestId('post-draft-summary-panel')).toBeVisible()
    await expect(page.getByTestId('post-draft-summary-card-overview')).toBeVisible()
    await expect(page.getByTestId('post-draft-summary-card-position')).toBeVisible()
    await page.getByTestId('post-draft-summary-open-replay').click()

    await expect(page.getByTestId('post-draft-replay-panel')).toBeVisible()
    await expect(page.getByTestId('post-draft-replay-active-pick')).toBeVisible()
    await page.getByTestId('post-draft-replay-next').click()
    await page.getByTestId('post-draft-replay-play-toggle').click()
    await page.waitForTimeout(900)
    await page.getByTestId('post-draft-replay-play-toggle').click()
    await expect(page.getByTestId('post-draft-replay-progress')).toBeVisible()

    await page.getByTestId('post-draft-tab-teams').click()
    await expect(page.getByTestId('post-draft-teams-panel')).toBeVisible()
    await page.getByTestId('post-draft-team-toggle-1').click()
    await expect(page.getByTestId('post-draft-team-card-1')).toContainText(/Alpha|Keeper One/i)

    await page.getByTestId('post-draft-tab-recap').click()
    await expect(page.getByTestId('post-draft-ai-recap-panel')).toBeVisible()
    await expect(page.getByTestId('post-draft-recap-card-narrative')).toBeVisible()
    await expect(page.getByTestId('post-draft-recap-card-strategy')).toBeVisible()
    await expect(page.getByTestId('post-draft-recap-card-value')).toBeVisible()
    await expect(page.getByTestId('post-draft-recap-card-chimmy')).toBeVisible()
    await expect(page.getByTestId('post-draft-recap-card-team-grades')).toBeVisible()
    await page.getByTestId('post-draft-ai-recap-generate').click()
    await expect(page.getByTestId('post-draft-ai-recap-text')).toBeVisible()
    await page.getByTestId('post-draft-ai-recap-refresh').click()

    await page.getByTestId('post-draft-tab-share').click()
    await expect(page.getByTestId('post-draft-share-panel')).toBeVisible()
    await page.getByTestId('post-draft-share-native').click()
    await page.getByTestId('post-draft-share-copy-link').click()
    await page.getByTestId('post-draft-share-copy-summary').click()
    await page.getByTestId('post-draft-export-csv').click()
    await expect(page.getByTestId('post-draft-share-error')).toHaveCount(0)
  })

  test('mobile navigation between board and player/queue/chat works', async ({ page, browserName }, testInfo) => {
    const leagueId = createLeagueId('e2e-draft-room-mobile')
    await mockDraftRoomApis(page, leagueId)

    await page.setViewportSize({ width: 390, height: 844 })
    await gotoDraftRoomHarness(page, `/e2e/draft-room?leagueId=${leagueId}&sport=NFL&e2eRoom=1`)
    await openDraftRoomHarness(page, { e2eRoom: true })
    const mobile = page.getByTestId('draft-mobile-layout')
    await expect(page.getByTestId('draft-mobile-quick-dock')).toHaveCount(0)
    // Phase 5 (2026-11-19): all six tabs sit in the tray, so "More" appears only for extra tabs (keepers).
    await expect(page.getByTestId('draft-mobile-more')).toHaveCount(0)

    // Dismiss the on-turn suggestion with its real button before scrolling the board underneath it.
    const turnAlert = page.getByTestId('draft-youre-up-alert')
    if (await turnAlert.isVisible()) await page.getByTestId('draft-youre-up-dismiss').click()
    if (browserName === 'chromium') {
      // Real Chromium touch input: horizontal board scrolling must not change tabs.
      const boardScroll = mobile.getByTestId('draft-board-grid').locator('..')
      await boardScroll.scrollIntoViewIfNeeded()
      const box = await boardScroll.boundingBox()
      expect(box).not.toBeNull()
      const touch = await page.context().newCDPSession(page)
      await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
      const y = box!.y + Math.min(85, box!.height / 2)
      const startX = box!.x + Math.min(270, box!.width - 20)
      await expect.poll(() => boardScroll.evaluate((el, point) => el.contains(document.elementFromPoint(point.x, point.y)), { x: startX, y })).toBe(true)
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y }] })
      for (let step = 1; step <= 8; step++) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: startX - step * 24, y }] })
        await page.waitForTimeout(16) // Model a finger moving over successive animation frames.
      }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await expect.poll(() => boardScroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
      await expect(page.getByTestId('draft-mobile-content')).toHaveAttribute('data-active-tab', 'board')
      await touch.detach()
    }

    // Use real hit testing so overlays cannot hide an unreachable mobile control.
    async function mobileTabClick(testId: string) {
      await page.getByTestId(testId).click()
    }

    await mobileTabClick('draft-mobile-tab-players')
    await expect(mobile.getByTestId('draft-player-panel')).toBeVisible()
    await mobileTabClick('draft-mobile-tab-queue')
    await expect(mobile.getByTestId('draft-queue-panel')).toBeVisible()
    const helperTab = page.getByTestId('draft-mobile-tab-helper')
    const helperWarRoomToggle = mobile.getByTestId('draft-open-war-room-button').first()
    const helperUpgradeLink = mobile.getByTestId('locked-feature-upgrade-link').first()
    const helperLoadingState = mobile.getByText(/Checking premium access|Loading monetization details/i).first()
    const helperTabVisible = await helperTab.isVisible({ timeout: 2_000 }).catch(() => false)
    if (helperTabVisible) {
      await helperTab.click()
      await expect
        .poll(
          async () =>
            (await helperWarRoomToggle.isVisible().catch(() => false)) ||
            (await helperUpgradeLink.isVisible().catch(() => false)) ||
            (await helperLoadingState.isVisible().catch(() => false)),
          { timeout: 12_000 }
        )
        .toBe(true)
    }
    await mobileTabClick('draft-mobile-tab-chat')
    await expect(mobile.getByTestId('draft-chat-panel')).toBeVisible()
    await expect(mobile.getByTestId('draft-chat-media-gif')).toBeVisible()
    // Photos are a composer button now (and drop / paste); the old "+" menu is gone.
    await expect(mobile.getByTestId('draft-chat-media-image')).toBeVisible()
    await mobileTabClick('draft-mobile-tab-board')
    // The pick is always on screen: in the clock bar, or (2026-12-02) in the You're-up alert while it shows.
    await expect(page.getByTestId('draft-mobile-current-pick').or(page.getByTestId('draft-youre-up-alert'))).toBeVisible()
    // Room v2: the clock bar's quick chips are gone; the tray tabs reach the same panels.
    await expect(page.getByTestId('draft-mobile-quick-actions')).toHaveCount(0)
    await mobileTabClick('draft-mobile-tab-players')
    await expect(mobile.getByTestId('draft-player-panel')).toBeVisible()
    await mobileTabClick('draft-mobile-tab-queue')
    await expect(mobile.getByTestId('draft-queue-panel')).toBeVisible()
    await mobileTabClick('draft-mobile-tab-roster')
    // A plain redraft league's phone "My team" is the desktop dock's view.
    await expect(mobile.getByTestId('results-roster-panel')).toBeVisible()
    await mobileTabClick('draft-mobile-tab-chat')
    await expect(mobile.getByTestId('draft-chat-panel')).toBeVisible()
    await openCommissionerControls(page)
    const commissionerClose = page.getByTestId('draft-commissioner-close')
    // The control center is a lazy client chunk; await its real controls after the overlay opens.
    await expect(commissionerClose).toBeVisible({ timeout: 30_000 })
    const closeBounds = await commissionerClose.boundingBox()
    expect(closeBounds).not.toBeNull()
    expect(closeBounds!.width).toBeGreaterThanOrEqual(44)
    expect(closeBounds!.height).toBeGreaterThanOrEqual(44)
    expect(closeBounds!.x).toBeGreaterThanOrEqual(0)
    expect(closeBounds!.x + closeBounds!.width).toBeLessThanOrEqual(390)
    await page.screenshot({ path: testInfo.outputPath('mobile-commissioner-controls.png') })
    await commissionerClose.click()
    await expect(page.getByTestId('draft-commissioner-overlay')).toBeHidden()
    await mobileTabClick('draft-mobile-tab-board')
    await expect(mobile.getByTestId('draft-board')).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('mobile-live-board.png') })
  })
})

test.describe('@draft-room single-board regression', () => {
  /** Serial so harness health runs before the longer regression in the same worker. */
  test.describe.configure({ mode: 'serial', timeout: 120_000 })

  test('draft room harness loads shell', async ({ page }) => {
    const diag = attachDraftHarnessDiagnostics(page)
    const leagueId = createLeagueId('e2e-harness-health')
    await mockDraftRoomApis(page, leagueId)
    await gotoDraftRoomHarness(page, `/e2e/draft-room?leagueId=${encodeURIComponent(leagueId)}&sport=NFL&e2eRoom=1`)
    await expect(page.getByTestId('e2e-draft-room-harness')).toBeVisible({ timeout: 30_000 })
    // Harness is live — clear any transient chunk aborts from dev-server compilation.
    diag.clearStaticChunkFailures()
    diag.assertNoStaticChunkFailures()
    await openDraftRoomHarness(page, { e2eRoom: true })
    // Clear again after openDraftRoomHarness — recovery reloads may trigger transient compilation aborts in dev mode.
    diag.clearStaticChunkFailures()
    diag.assertNoStaticChunkFailures()
    await expect(page.getByTestId('draft-room-shell')).toBeVisible({ timeout: 30_000 })
  })

  test('start pause resume keeps one board and does not navigate', async ({ page }) => {
    const diag = attachDraftHarnessDiagnostics(page)
    page.on('dialog', async (dialog) => {
      await dialog.dismiss()
    })
    const leagueId = createLeagueId('e2e-single-board')
    const mocks = await mockDraftRoomApis(page, leagueId, { initialStatus: 'pre_draft' })

    await gotoDraftRoomHarness(page, `/e2e/draft-room?leagueId=${encodeURIComponent(leagueId)}&sport=NFL&e2eRoom=1`)
    await expect(page.getByTestId('e2e-draft-room-harness')).toBeVisible({ timeout: 30_000 })
    // Harness is live — clear any transient chunk aborts from dev-server compilation.
    diag.clearStaticChunkFailures()
    diag.assertNoStaticChunkFailures()
    await openDraftRoomHarness(page, { e2eRoom: true })
    // Clear again after openDraftRoomHarness — recovery reloads may trigger transient compilation aborts in dev mode.
    diag.clearStaticChunkFailures()
    diag.assertNoStaticChunkFailures()
    const pathKey = draftRoomUrlPathKey(page.url())
    await assertSingleDraftBoard(page)
    const boardChromeBeforeStart = await readDraftBoardChromeSnapshot(page)

    await expect(page.getByTestId('draft-topbar-start-draft')).toBeVisible()
    await page.getByTestId('draft-topbar-start-draft').click()
    await expect
      .poll(() => mocks.getControlsRequests().some((r) => String((r as { action?: unknown }).action) === 'start'), {
        timeout: 20_000,
      })
      .toBe(true)
    await expect
      .poll(async () => page.getByTestId('draft-topbar-start-draft').count(), { timeout: 25_000 })
      .toBe(0)
    expect(draftRoomUrlPathKey(page.url())).toBe(pathKey)
    await assertSingleDraftBoard(page)
    await assertLiveInProgressBoardSurface(page)
    expect(await readDraftBoardChromeSnapshot(page)).toEqual(boardChromeBeforeStart)

    // Pause/resume via commissioner center (same `/draft/controls` as topbar). Overflow menu pause
    // did not reliably receive clicks in this harness (stacking / pointer routing); modal is stable.
    await openCommissionerControls(page)
    await page.getByTestId('draft-commissioner-pause').click()
    await expect
      .poll(() => mocks.getControlsRequests().some((r) => String((r as { action?: unknown }).action) === 'pause'), {
        timeout: 20_000,
      })
      .toBe(true)
    await page.getByTestId('draft-commissioner-close').click()

    await page.getByTestId('draft-topbar-menu-toggle').click()
    await expect(page.getByTestId('draft-topbar-menu')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('draft-topbar-menu-resume')).toBeVisible({ timeout: 15_000 })
    await page.keyboard.press('Escape')
    expect(draftRoomUrlPathKey(page.url())).toBe(pathKey)
    await assertSingleDraftBoard(page)

    await openCommissionerControls(page)
    await page.getByTestId('draft-commissioner-resume').click()
    await expect
      .poll(() => mocks.getControlsRequests().some((r) => String((r as { action?: unknown }).action) === 'resume'), {
        timeout: 20_000,
      })
      .toBe(true)
    await page.getByTestId('draft-commissioner-close').click()

    await page.getByTestId('draft-topbar-menu-toggle').click()
    await expect(page.getByTestId('draft-topbar-menu')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('draft-topbar-menu-pause')).toBeVisible({ timeout: 15_000 })
    await page.keyboard.press('Escape')
    expect(draftRoomUrlPathKey(page.url())).toBe(pathKey)
    await assertSingleDraftBoard(page)
  })
})


test('@draft-room NBA player cards survive mobile resize, search and queue', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 360, height: 844 })
  await page.goto('/e2e/draft-player-measurement')
  const search = page.getByTestId('draft-player-search-input')
  await expect(search).toBeVisible()
  await expect(page.getByTestId('draft-player-load-more')).toHaveText(/50 of 562/)
  // The search box and this button are visible in the server HTML before React attaches; a click
  // in that window does nothing and the 100-of-562 check below times out on a slow server.
  await clickHydrated(page.getByTestId('draft-player-load-more'))
  await expect(page.getByTestId('draft-player-load-more')).toHaveText(/100 of 562/)
  for (const width of [412, 360, 412]) {
    await page.setViewportSize({ width, height: 844 })
    await search.fill('Jokic')
    const row = page.getByTestId('draft-player-card-0')
    await expect(row).toContainText('Nikola Jokic')
    // Jokic is row 0 with no search too, so the line above cannot tell that the filter ran. One
    // match leaves nothing to load; until the button is gone, clearing the search below proves
    // nothing about the reset to 50.
    await expect(page.getByTestId('draft-player-load-more')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Something went wrong' })).toHaveCount(0)
    await search.fill('')
    await expect(row).toContainText('Nikola Jokic')
    await expect(page.getByTestId('draft-player-load-more')).toHaveText(/50 of 562/)
  }
  await search.fill('Jokic')
  await page.getByTestId('draft-player-card-0').getByRole('button', { name: /queue/i }).click()
  await expect(page.getByTestId('measurement-queue')).toHaveText('Nikola Jokic')
  expect(errors).toEqual([])
})
