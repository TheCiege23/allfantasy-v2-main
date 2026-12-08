import React from 'react'
import { createRequire } from 'node:module'
import { NextRequest } from 'next/server'
import { expect, vi } from 'vitest'
import { GET, POST } from '@/app/api/tournament/[tournamentId]/season-recovery/route'
import { POST as register } from '@/app/api/tournament/season-registration/route'
import { POST as saveFormatPlan } from '@/app/api/tournament/format-plan/route'
import { loadSeasonBlueprint } from '@/lib/tournament/seasonBlueprintStore'
import { loadSeasonFormatPlan } from '@/lib/tournament/seasonFormatPlanStore'
import { TOURNAMENT_SPORT_FORMATS } from '@/lib/tournament/seasonFormatPreview'
import { SeasonRecoveryPanel } from '@/components/tournament/SeasonRecoveryPanel'
import { SeasonReportsPanel } from '@/components/tournament/SeasonReportsPanel'
import { GET as readReport } from '@/app/api/tournament/[tournamentId]/season-reports/route'
import { SeasonRoomOperations } from '@/components/tournament/SeasonRoomOperations'
import { prisma } from '@/lib/prisma'
import { getNotificationsCenter } from '@/lib/core-app/notificationsCenter'
import { runSeasonTournament } from '@/lib/tournament/seasonTournamentAutomation'
import { seasonResourceId } from '@/lib/domain/seasonTournamentLeague'
import { seasonScoringId } from '@/lib/tournament/seasonDraftHandoff'
import { controlSeasonDraft } from '@/lib/tournament/seasonDraftControls'
import { loadSeasonRoomOperations } from '@/lib/tournament/seasonRoomOperations'
import { loadSeasonStage } from '@/lib/tournament/seasonRounds'

const harness = vi.hoisted(() => ({ viewer: '', refresh: () => {}, requests: [] as unknown[], lastCorrection: '' }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: harness.viewer } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: harness.refresh }) }))

type Room = { leagueId: string | null; draftSessionId: string | null }

export async function verifyFixtureInvite(tournamentId: string, manager: string, token: string, publicationId: string, acceptedHash: string) {
  const join = (extra: Record<string, unknown> = {}) => register(new NextRequest('https://hub.example.invalid/api/tournament/season-registration', {
    method: 'POST', body: JSON.stringify({ action: 'join', tournamentId, token, publicationId, acceptedHash, acceptedRules: true, ...extra }),
  }))
  try {
    harness.viewer = ''
    expect((await join()).status).toBe(401)
    harness.viewer = manager
    expect((await join({ acceptedRules: false })).status).toBe(400)
    expect((await join({ acceptedHash: 'stale-publication' })).status).toBe(409)
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await join()
      expect(result.status).toBe(200)
      expect(await result.json()).toMatchObject({ status: 'registered' })
    }
  } finally { harness.viewer = '' }
  expect(await prisma.tournamentParticipant.count({ where: { tournamentId, userId: manager, status: 'registered' } })).toBe(1)
  console.log('Tournament invitation API: sign-in and rule acceptance required, stale version rejected, repeat join kept one seat.')
}

export async function verifyOtherSportFormatPlans(owner: string, other: string) {
  const save = (config: Record<string, unknown>, saved?: { tournamentId: string; revision: string }, activate?: true) =>
    saveFormatPlan(new NextRequest('https://hub.example.invalid/api/tournament/format-plan', {
      method: 'POST', body: JSON.stringify({ config, saved, activate }),
    }))
  try {
    for (const sport of ['MLB', 'NBA', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'] as const) {
      const max = TOURNAMENT_SPORT_FORMATS[sport].maxOpeningLeagues
      const mlbDates = sport === 'MLB' ? { opensOn: '2027-06-02', endsOn: '2027-09-26' } : undefined
      const config = { name: sport + ' pilot plan', sport, openingLeagues: max, draftType: 'snake', ...(mlbDates ? { mlbDates } : {}) }
      harness.viewer = owner
      expect((await save({ ...config, openingLeagues: max + 1 })).status).toBe(400)
      const response = await save(config)
      expect(response.status).toBe(201)
      const { tournamentId } = await response.json()
      const plan = (await loadSeasonFormatPlan(tournamentId, owner))!
      expect(plan.config).toEqual(config)
      expect(await loadSeasonFormatPlan(tournamentId, other)).toBeNull()
      const revision = { tournamentId, revision: plan.revision }
      harness.viewer = other
      expect((await save({ ...config, openingLeagues: 3 }, revision)).status).toBe(409)
      harness.viewer = owner
      expect((await save({ ...config, openingLeagues: 3 }, revision)).status).toBe(200)
      expect((await save(config, revision)).status).toBe(409)
      expect(await prisma.tournamentShell.findUnique({ where: { id: tournamentId } })).toMatchObject({
        status: 'blueprint', sport, maxParticipants: 36, teamsPerLeague: 12,
        ...(mlbDates ? { redraftWeek: 8, eliteRedraftWeek: 15, championshipWeek: 16 } : {}),
      })
      const current = (await loadSeasonFormatPlan(tournamentId, owner))!
      const nextRevision = { tournamentId, revision: current.revision }
      harness.viewer = other
      expect((await save(current.config, nextRevision, true)).status).toBe(409)
      harness.viewer = owner
      expect((await save(current.config, revision, true)).status).toBe(409)
      const activated = await save(current.config, nextRevision, true)
      expect(activated.status).toBe(200)
      expect(await activated.json()).toEqual({ tournamentId })
      expect(await loadSeasonFormatPlan(tournamentId, owner)).toBeNull()
      const playable = (await loadSeasonBlueprint(tournamentId, owner))!
      expect(playable.config).toMatchObject({ sport, participants: 36, draftType: 'snake' })
      expect(playable.stages.map(stage => stage.participants)).toEqual([36, 24, 12])
      expect(await prisma.tournamentLeague.count({ where: { tournamentId } })).toBe(0)
    }
  } finally { harness.viewer = '' }
  console.log('Activated saved plans for MLB, NBA, NHL, NCAAF, NCAAB and Soccer under their existing IDs; stale and unauthorized writes were rejected.')
}

type Testing = typeof import('@testing-library/react/pure')
type HubControls = Pick<Testing, 'fireEvent' | 'waitFor' | 'within'> & {
  screen: ReturnType<Testing['within']>
  click: (element: HTMLElement) => Promise<void>
}

async function throughTournamentHub(tournamentId: string, owner: string, now: Date,
  test: (controls: HubControls) => Promise<void>, roomHref?: string, reportId?: string,
) {
  // Initialize the server modules in Node and give only the rendered UI a DOM.
  const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
    JSDOM: new (markup: string, options: { url: string }) => { window: Window }
  }
  const url = new URL(roomHref ?? '', 'https://hub.example.invalid')
  const dom = new JSDOM('', { url: url.href })
  vi.stubGlobal('window', dom.window)
  vi.stubGlobal('self', dom.window)
  vi.stubGlobal('document', dom.window.document)
  vi.stubGlobal('navigator', dom.window.navigator)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const { act, cleanup, configure, fireEvent, getConfig, render, waitFor, within } = await import('@testing-library/react/pure')
  const { asyncUtilTimeout } = getConfig()
  configure({ asyncUtilTimeout: 20_000 })
  const screen = within(dom.window.document.body)
  harness.viewer = owner
  harness.requests.length = 0
  harness.lastCorrection = ''
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  const context = { params: Promise.resolve({ tournamentId }) }
  let pendingRequest: Promise<Response> | undefined
  const click = async (element: HTMLElement) => {
    await act(async () => {
      fireEvent.click(element)
      await pendingRequest
    })
    await act(async () => { await pendingRefresh })
  }
  const path = '/api/tournament/' + tournamentId + '/season-recovery'
  vi.stubGlobal('fetch', async (resource: string, init?: ConstructorParameters<typeof NextRequest>[1]) => {
    const url = new URL(resource, 'https://hub.example.invalid')
    if (url.origin !== 'https://hub.example.invalid') throw new Error('Unexpected origin in isolated Hub replay.')
    if (reportId && url.pathname === '/api/tournament/' + tournamentId + '/season-reports' && (init?.method ?? 'GET') === 'GET') {
      return readReport(new NextRequest(url, init), context)
    }
    if (url.pathname !== path) throw new Error('Unexpected fetch in isolated Hub replay.')
    const request = new NextRequest(url, init)
    if (request.method === 'POST') {
      const body = JSON.parse(String(init?.body))
      harness.requests.push(body)
      pendingRequest = POST(request, context).then(async response => {
        if (body.action === 'correct' && response.ok) harness.lastCorrection = (await response.clone().json()).caseId
        return response
      })
    } else {
      pendingRequest = GET(request, context)
    }
    return pendingRequest
  })

  const view = async () => <>
    <SeasonRoomOperations view={(await loadSeasonRoomOperations(tournamentId, owner))!}
      initialRoomKey={url.searchParams.get('room') ?? undefined} initialStage={Number(url.searchParams.get('stage')) || undefined} />
    <SeasonRecoveryPanel tournamentId={tournamentId} isOwner roto={Boolean((await loadSeasonBlueprint(tournamentId, owner))?.config.mlbRoto)} />
    {reportId && <SeasonReportsPanel tournamentId={tournamentId} initialReportId={reportId} />}
  </>
  let pendingRefresh = Promise.resolve()
  try {
    const layout = await view()
    const page = await act(async () => render(layout))
    harness.refresh = () => {
      pendingRefresh = pendingRefresh.then(async () => { page.rerender(await view()) })
    }
    await test({ screen, fireEvent, within, waitFor, click })
  } finally {
    try {
      const refreshButton = screen.queryByRole('button', { name: 'Refresh recovery' }) as HTMLButtonElement | null
      if (refreshButton?.disabled) await waitFor(() => expect(refreshButton.disabled).toBe(false))
      await act(async () => { await pendingRefresh })
    } finally {
      harness.refresh = () => {}
      cleanup()
      configure({ asyncUtilTimeout })
      dom.window.close()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  }
}

function expectVisibleRooms(screen: HubControls['screen'], count: number, stage?: number, label?: string) {
  const table: HTMLElement = screen.getByRole('table', { name: 'Tournament rooms' })
  const rows = Array.from(table.querySelectorAll<HTMLTableRowElement>('tbody tr[id]'))
  expect(rows).toHaveLength(count)
  if (stage !== undefined) {
    expect((screen.getByLabelText('Room stage') as HTMLSelectElement).value).toBe(String(stage))
    for (const row of rows) expect(row.querySelector('th')?.textContent).toMatch(new RegExp('^Stage ' + stage + ' ·'))
  }
  if (label) {
    for (const row of rows) expect(row.cells[2]!.textContent).toBe(label)
  }
  return rows
}

export async function verifyFixtureRoomTable(
  tournamentId: string, owner: string, stage: number, count: number, at: Date, label: string, inspectFilters = false,
) {
  await throughTournamentHub(tournamentId, owner, at, async ({ screen, fireEvent, click }) => {
    expectVisibleRooms(screen, count, stage, label)
    if (!inspectFilters) return
    const drafts = await prisma.tournamentLeague.findMany({ where: { tournamentId, round: { roundNumber: stage } },
      select: { slug: true, draftSessionId: true },
    })
    for (const draft of drafts) {
      const room = screen.getByRole('table', { name: 'Tournament rooms' }).querySelector('#room-' + draft.slug)
      expect(room?.querySelector('a')?.getAttribute('href')).toBe('/drafts/' + draft.draftSessionId)
    }
    const divisionFilter = screen.getByLabelText('Division')
    for (const division of ['Black', 'Gold']) {
      fireEvent.change(divisionFilter, { target: { value: division } })
      const rows = expectVisibleRooms(screen, 10, 1, label)
      expect(rows.every(row => row.querySelector('th small')?.textContent === division)).toBe(true)
    }
    fireEvent.change(divisionFilter, { target: { value: '' } })
    const attentionFilter = screen.getByRole('checkbox', { name: 'Needs attention' })
    await click(attentionFilter)
    expectVisibleRooms(screen, 0, 1)
    expect(screen.getByText('No rooms match these filters.')).toBeTruthy()
    await click(attentionFilter)
    const stageFilter = screen.getByLabelText('Room stage')
    fireEvent.change(stageFilter, { target: { value: 'all' } })
    expectVisibleRooms(screen, 31)
    fireEvent.change(stageFilter, { target: { value: '3' } })
    expectVisibleRooms(screen, 1, 3, 'Placement pending')
    await click(screen.getByRole('button', { name: 'Refresh rooms' }))
    expectVisibleRooms(screen, 1, 3, 'Placement pending')
    fireEvent.change(stageFilter, { target: { value: '1' } })
    expectVisibleRooms(screen, count, 1, label)
    console.log(JSON.stringify({ scenario: 'Hub room filters before scheduled start', defaultRows: count, allStages: 31,
      futureStageRows: 1, blackRooms: 10, goldRooms: 10, attentionRooms: 0 }))
  })
}

export async function verifyOverdueDraftRooms(tournamentId: string, owner: string, at: Date, issue: string, keys: string[]) {
  await throughTournamentHub(tournamentId, owner, at, async ({ screen, fireEvent, click }) => {
    expectVisibleRooms(screen, 20, 1)
    await click(screen.getByRole('checkbox', { name: 'Needs attention' }))
    const matchingRooms = expectVisibleRooms(screen, keys.length, 1)
    expect(matchingRooms.map(row => row.id).sort()).toEqual(keys.map(key => 'room-' + key).sort())
    expect(matchingRooms.every(row => row.cells[2]!.textContent?.includes(issue))).toBe(true)
    const divisionFilter = screen.getByLabelText('Division')
    for (const division of ['Black', 'Gold']) {
      fireEvent.change(divisionFilter, { target: { value: division } })
      const expected = matchingRooms.filter(row => row.querySelector('th small')?.textContent === division)
      expect(expectVisibleRooms(screen, expected.length, 1).map(row => row.id)).toEqual(expected.map(row => row.id))
    }
    await click(screen.getByRole('button', { name: 'Refresh rooms' }))
    expect((screen.getByLabelText('Division') as HTMLSelectElement).value).toBe('Gold')
    expect((screen.getByRole('checkbox', { name: 'Needs attention' }) as HTMLInputElement).checked).toBe(true)
    console.log(JSON.stringify({ scenario: 'Hub overdue drafts', issue, matchingRooms: keys.length }))
  })
}

export async function fixtureCommissionerAlerts(tournamentId: string, owner: string, type: string) {
  const records = await prisma.platformNotification.findMany({ where: { type, meta: { path: ['tournamentId'], equals: tournamentId } } })
  expect(records.every(record => record.userId === owner)).toBe(true)
  const feed = await getNotificationsCenter({ userId: owner, issues: [] })
  const alerts = feed.rest.filter(row => records.some(record => record.id === row.id))
  expect(alerts).toHaveLength(records.length)
  for (const alert of alerts) {
    expect(alert.kind).toBe('commissioner')
    if (type !== 'tournament_scoring_cleared') expect(alert.action?.label).toBe('Open affected room')
  }
  return alerts
}

async function verifyCommissionerRoomLink(tournamentId: string, owner: string, at: Date, href: unknown, key: string) {
  expect(href).toBe('/tournament-hub/' + tournamentId + '?room=' + key + '#room-' + key)
  await throughTournamentHub(tournamentId, owner, at, async ({ screen }) => {
    const room = document.getElementById(window.location.hash.slice(1))
    expect(room?.id).toBe('room-' + key)
    expect((screen.getByLabelText('Room stage') as HTMLSelectElement).value).toBe(key.split('-')[1])
  }, String(href))
}

export async function verifyDraftStartAlert(tournamentId: string, owner: string, at: Date, key: string) {
  const alerts = await fixtureCommissionerAlerts(tournamentId, owner, 'tournament_draft_overdue')
  expect(alerts).toHaveLength(1)
  expect(alerts[0]).toMatchObject({ title: 'Draft start overdue · Opening League 01', read: false, meta: { milestone: 'start' } })
  await verifyCommissionerRoomLink(tournamentId, owner, at, alerts[0]!.action?.href, key)
  console.log(JSON.stringify({ scenario: 'Commissioner overdue draft start alert', room: key, deliveries: 1 }))
}

export async function verifyDraftDeadlineAlert(tournamentId: string, owner: string, at: Date, key: string) {
  const check = () => runSeasonTournament(tournamentId, at, { progressDraft: async () => {} })
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await check()).toMatchObject({ advanced: false, errors: [] })
  }
  const alerts = (await fixtureCommissionerAlerts(tournamentId, owner, 'tournament_draft_overdue'))
    .filter(row => (row.meta as { milestone?: string } | null)?.milestone === 'completion')
  expect(alerts).toHaveLength(1)
  expect(alerts[0]).toMatchObject({ title: 'Draft completion overdue · Opening League 01', read: false })
  await verifyCommissionerRoomLink(tournamentId, owner, at, alerts[0]!.action?.href, key)
  console.log(JSON.stringify({ scenario: 'Commissioner overdue draft alert', room: key, deliveries: alerts.length, attempts: 2 }))
}

export async function verifyMissingFixtureScore(
  tournamentId: string, owner: string, roomId: string, period: number, at: Date, receiveScore: () => Promise<void>,
  field = { openingRooms: 20, nextRooms: 10, advancers: 120, checkProvisioning: true },
) {
  let scoringAlertHref: unknown
  let affectedKey = ''
  const clearedAt = new Date(at.getTime() + 25 * 60_000)
  const scoringAlerts = () => fixtureCommissionerAlerts(tournamentId, owner, 'tournament_scoring_blocker')
  const recoveryAlerts = () => fixtureCommissionerAlerts(tournamentId, owner, 'tournament_scoring_cleared')
  expect(await scoringAlerts()).toHaveLength(0)
  await throughTournamentHub(tournamentId, owner, at, async ({ screen, fireEvent, click, within, waitFor }) => {
    const room = (await loadSeasonRoomOperations(tournamentId, owner))!.rooms.find(row => row.leagueId === roomId)!
    expectVisibleRooms(screen, field.openingRooms, 1)
    const blocked = await screen.findByRole('region', { name: 'Advancement status' })
    expect(within(blocked).getByText(new RegExp((field.openingRooms - 1) + ' of ' + field.openingRooms + ' rooms finalized'))).toBeTruthy()
    const roomLink = within(blocked).getByRole('link', { name: room.name })
    expect(roomLink.getAttribute('href')).toBe('#room-' + room.key)
    const attentionFilter = screen.getByRole('checkbox', { name: 'Needs attention' })
    await click(attentionFilter)
    const [blockedRow] = expectVisibleRooms(screen, 1, 1)
    expect(blockedRow!.id).toBe('room-' + room.key)
    expect(blockedRow!.cells[2]!.textContent).toContain('Awaiting final scores for week ' + period)
    if (room.division) {
      const divisionFilter = screen.getByLabelText('Division')
      fireEvent.change(divisionFilter, { target: { value: room.division } })
      expect(expectVisibleRooms(screen, 1, 1)[0]!.id).toBe(blockedRow!.id)
      fireEvent.change(divisionFilter, { target: { value: room.division === 'Black' ? 'Gold' : 'Black' } })
      expectVisibleRooms(screen, 0, 1)
    } else {
      expect(screen.queryByLabelText('Division')).toBeNull()
    }
    await click(roomLink)
    expect(expectVisibleRooms(screen, 1, 1)[0]!.id).toBe(blockedRow!.id)

    const stageFilter = screen.getByLabelText('Room stage')
    fireEvent.change(stageFilter, { target: { value: '3' } })
    expectVisibleRooms(screen, 0, 3)
    await click(roomLink)
    expect(expectVisibleRooms(screen, 1, 1)[0]!.id).toBe(blockedRow!.id)

    expect(screen.queryByText('Scoring blocker history')).toBeNull()
    const check = () => click(screen.getByRole('button', { name: 'Check scoring and advancement' }))
    await check()
    await screen.findByText('Scoring check finished. Advancement status refreshed.')
    expect(await loadSeasonStage(tournamentId, 2)).toBeNull()
    expect(await prisma.tournamentAuditLog.count({ where: { id: seasonResourceId(roomId, 'score-delay:' + period) } })).toBe(1)
    const refreshedRoom = (await loadSeasonRoomOperations(tournamentId, owner))!.rooms.find(row => row.key === room.key)!
    expect(refreshedRoom.scoreDelayPeriods).toEqual([period])
    expect(await prisma.redraftMatchup.count({ where: { leagueId: roomId, week: period, status: 'final' } })).toBe(0)
    const historyToggle: HTMLElement = await screen.findByText('Scoring blocker history')
    await click(historyToggle)
    const history: HTMLElement = screen.getByRole('list', { name: 'Scoring blocker history' })
    const historyRow = within(history).getByRole('listitem')
    expect(historyRow.textContent).toContain(room.name + ' · Stage 1 · Week ' + period)
    expect(within(historyRow).getByText('Still blocking')).toBeTruthy()
    expect(historyRow.querySelector('time')?.getAttribute('datetime')).toBe(at.toISOString())

    const alerts = await scoringAlerts()
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ title: 'Scoring is blocking advancement · ' + room.name, read: false,
      detail: 'Stage 1 is waiting on final scores for week ' + period + '.' })
    scoringAlertHref = alerts[0]!.action?.href
    affectedKey = room.key
    await check()
    expect(await scoringAlerts()).toHaveLength(1)
    expect(await recoveryAlerts()).toHaveLength(0)
    expect(within(history).getAllByRole('listitem')).toHaveLength(1)

    // The score arrives independently of the Hub. The owner's next click runs the real worker.
    await receiveScore()
    vi.setSystemTime(clearedAt)
    await check()
    await screen.findByText('Advancement complete. The next field is ready.')
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Advancement status' })).toBeNull())
    expectVisibleRooms(screen, field.nextRooms, 2, 'Placement pending')
    expect(await recoveryAlerts()).toHaveLength(0)
    expect((await loadSeasonStage(tournamentId, 2))!.manifest.leagues.flatMap(item => item.members)).toHaveLength(field.advancers)
    expect(harness.requests).toEqual([{ action: 'retry' }, { action: 'retry' }, { action: 'retry' }])
    expect(await scoringAlerts()).toHaveLength(1)
    const cleared = within(history).getByRole('listitem')
    expect(cleared.textContent).toContain('Cleared')
    expect(within(cleared).queryByText('Still blocking')).toBeNull()
    expect(Array.from((cleared as HTMLElement).querySelectorAll('time'), element => element.getAttribute('datetime')))
      .toEqual([at.toISOString(), clearedAt.toISOString()])
    await click(within(cleared).getByRole('link', { name: room.name }))
    expect(expectVisibleRooms(screen, field.openingRooms, 1).some(row => row.id === 'room-' + room.key)).toBe(true)
    console.log(JSON.stringify({ scenario: 'Hub scoring blocker history', room: room.name, period, openedAt: at.toISOString(), clearedAt: clearedAt.toISOString() }))
    console.log(JSON.stringify({ scenario: 'Hub missing result', room: room.name, division: room.division, period,
      progress: (field.openingRooms - 1) + ' of ' + field.openingRooms, attentionRooms: 1, otherDivisionRooms: 0, advancedAfterResult: field.advancers }))
  })
  await verifyCommissionerRoomLink(tournamentId, owner, clearedAt, scoringAlertHref, affectedKey)
  console.log(JSON.stringify({ scenario: 'Commissioner scoring blocker alert', room: affectedKey, period, deliveries: 1, openedAfterAdvancement: true }))

  if (!field.checkProvisioning) return

  // The scheduled worker provisions the next field and sends the alert once rooms exist.
  expect(await runSeasonTournament(tournamentId, clearedAt)).toMatchObject({ processed: 10, advanced: false, errors: [] })
  const expectedHref = '/tournament-hub/' + tournamentId + '?stage=2#room-operations'
  const ready = await recoveryAlerts()
  expect(ready).toHaveLength(1)
  expect(ready[0]).toMatchObject({ title: 'Scoring cleared · Stage 2 rooms are ready', read: false,
    detail: 'Stage 1 scores are final. 120 advancing managers have been placed in 10 rooms.',
    action: { href: expectedHref, label: 'Open Stage 2 rooms', external: false },
  })
  await throughTournamentHub(tournamentId, owner, clearedAt, async ({ screen }) => {
    expect(document.getElementById(window.location.hash.slice(1))?.id).toBe('room-operations')
    const rows = expectVisibleRooms(screen, 10, 2, 'Draft scheduled')
    expect(rows.every(row => row.cells[1]!.textContent === '12/12')).toBe(true)
  }, ready[0]!.action!.href)
  expect(await runSeasonTournament(tournamentId, clearedAt)).toMatchObject({ processed: 10, advanced: false, errors: [] })
  expect((await recoveryAlerts()).map(alert => alert.id)).toEqual([ready[0]!.id])
  console.log(JSON.stringify({ scenario: 'Commissioner scoring recovery alert', stage: 2, managers: 120, rooms: 10, deliveries: 1 }))
}

export async function verifyLateFixtureCorrection(
  tournamentId: string, owner: string, staff: string, openingLeagueId: string, rooms: Room[], at: Date,
) {
  const original = await prisma.redraftMatchup.findFirstOrThrow({
    where: { seasonId: seasonScoringId(openingLeagueId), week: 9 }, orderBy: { id: 'asc' },
    include: { homeRoster: { select: { ownerName: true } }, awayRoster: { select: { ownerName: true } } },
  })
  const before = (await loadSeasonStage(tournamentId, 2))!
  const ids = rooms.map(room => room.draftSessionId!)
  const originalPicks = await prisma.draftPick.findMany({ where: { sessionId: { in: ids } } })
  expect(originalPicks).toHaveLength(1)
  await prisma.tournamentShellGrant.create({ data: { tournamentId, userId: staff, grantedByUserId: owner,
    role: 'co_commissioner', canAdvance: true } })

  await throughTournamentHub(tournamentId, owner, at, async ({ screen, fireEvent, click, waitFor }) => {
    expectVisibleRooms(screen, 10, 2, 'Draft in progress')
    const divisionFilter = screen.getByLabelText('Division')
    for (const division of ['Black', 'Gold']) {
      const expected = before.manifest.leagues.filter(room => room.members.some(member => member.division === division))
        .map(room => 'room-' + room.key)
      expect(expected.length).toBeGreaterThan(0)
      fireEvent.change(divisionFilter, { target: { value: division } })
      expect(expectVisibleRooms(screen, expected.length, 2).map(row => row.id).sort()).toEqual(expected.sort())
    }
    fireEvent.change(divisionFilter, { target: { value: '' } })
    await click(await screen.findByText('Review a finalized matchup'))
    fireEvent.change(screen.getByLabelText('Scoring period'), { target: { value: '9' } })
    await click(screen.getByRole('button', { name: 'Load finalized matchups' }))
    const matchup = await screen.findByLabelText('Finalized matchup')
    fireEvent.change(matchup, { target: { value: original.id } })
    fireEvent.change(screen.getByLabelText('Corrected away score'), { target: { value: '150' } })
    fireEvent.change(screen.getByLabelText('Correction reason'), { target: { value: 'Synthetic correction after qualifier rooms opened.' } })
    await click(screen.getByRole('button', { name: 'Open correction review' }))

    await screen.findByText(/Downstream assignments have been issued/)
    const impact = screen.getByText(/changed seeds/).textContent
    expect(impact).toContain('Entering · ' + original.awayRoster!.ownerName)
    expect(impact).toContain('Leaving · ' + original.homeRoster.ownerName)
    expect(screen.queryByRole('button', { name: 'Apply reviewed correction' })).toBeNull()
    expect(await prisma.draftSession.count({ where: { id: { in: ids }, status: 'paused' } })).toBe(10)
    await waitFor(() => expectVisibleRooms(screen, 10, 2, 'Draft paused'))
    fireEvent.change(screen.getByLabelText('Reason for resolution'), { target: { value: 'Retain issued seats and draft picks.' } })
    await click(screen.getByRole('button', { name: 'Keep saved outcome and release hold' }))

    const resume = await screen.findByRole('button', { name: 'Resume 10 drafts from this case' })
    const request = harness.requests.find((value): value is { action: string; caseId: string } =>
      !!value && typeof value === 'object' && 'action' in value && value.action === 'resolve')!
    const path = '/api/tournament/' + tournamentId + '/season-recovery'
    const attempt = () => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resume_drafts', caseId: request.caseId }) })
    harness.viewer = staff
    const unauthorized = await attempt()
    harness.viewer = owner
    expect(unauthorized.status).toBe(404)
    expect(await prisma.draftSession.count({ where: { id: { in: ids }, status: 'paused' } })).toBe(10)

    await click(resume)
    await screen.findByText('Resumed 10 drafts.')
    await waitFor(() => expect(screen.queryByRole('button', { name: /Resume .*from this case/ })).toBeNull())
    await waitFor(() => expectVisibleRooms(screen, 10, 2, 'Draft in progress'))
    expect(await prisma.draftSession.count({ where: { id: { in: ids }, status: 'in_progress' } })).toBe(10)
    expect(await loadSeasonStage(tournamentId, 2)).toEqual(before)
    expect(await prisma.redraftMatchup.findUnique({ where: { id: original.id } })).toMatchObject({ awayScore: original.awayScore })
    expect(await prisma.draftPick.findMany({ where: { sessionId: { in: ids } } })).toEqual(originalPicks)
    expect(await (await attempt()).json()).toMatchObject({ resumed: 0, remaining: 0 })
    // A pause made after the case was resolved must not be resumed by a replayed case request.
    const other = rooms[0]!
    expect(await controlSeasonDraft(other.leagueId!, 'pause', owner)).toBe(true)
    expect(await (await attempt()).json()).toMatchObject({ resumed: 0, remaining: 0 })
    expect(await prisma.draftSession.findUnique({ where: { id: other.draftSessionId! } }))
      .toMatchObject({ status: 'paused', pausedByUserId: owner })
    expect(await controlSeasonDraft(other.leagueId!, 'resume', owner)).toBe(true)
    expect(await prisma.tournamentAuditLog.count({ where: { tournamentId, action: 'season_draft_resume',
      data: { path: ['recoveryCaseId'], equals: request.caseId } } })).toBe(10)
    console.log(JSON.stringify({ scenario: 'Hub late correction', roomsResumed: 10, ownerOnly: true, repeatChanged: 0, picksPreserved: 1 }))
  })
}

export async function verifyFixtureCorrectionReview(
  tournamentId: string, owner: string, at: Date,
  { matchupId, period, homeScore, awayScore, entering, leaving, resolution, staff, roto = false, staleCorrection, onMovement }: {
    matchupId: string; period: number; homeScore?: number; awayScore?: number; entering: string; leaving?: string; roto?: boolean
    resolution: 'apply' | 'reissue' | 'retain'; staff?: string
    staleCorrection?: () => Promise<() => Promise<unknown>>
    onMovement?: (entering: string[], leaving: string[]) => void
  },
) {
  let reviewedLeaving = ''
  await throughTournamentHub(tournamentId, owner, at, async ({ screen, fireEvent, click, waitFor }) => {
    await click(await screen.findByText(roto ? 'Review a roto correction' : 'Review a finalized matchup'))
    fireEvent.change(screen.getByLabelText('Scoring period'), { target: { value: String(period) } })
    await click(screen.getByRole('button', { name: roto ? 'Load finalized leagues' : 'Load finalized matchups' }))
    fireEvent.change(await screen.findByLabelText(roto ? 'Finalized league' : 'Finalized matchup'), { target: { value: matchupId } })
    if (!roto) {
      fireEvent.change(screen.getByLabelText('Corrected home score'), { target: { value: String(homeScore) } })
      fireEvent.change(screen.getByLabelText('Corrected away score'), { target: { value: String(awayScore) } })
    }
    fireEvent.change(screen.getByLabelText('Correction reason'), { target: { value: 'Compare the revised box score with the published standings.' } })
    await click(screen.getByRole('button', { name: roto ? 'Preview roto correction' : 'Open correction review' }))
    const impact = (await screen.findByText(/changed seeds/)).textContent
    const reviewedEntering = impact?.match(/Entering · (.+?)\.(?: Leaving|$)/)?.[1]?.split(', ') ?? []
    expect(reviewedEntering).toContain(entering)
    reviewedLeaving = impact?.match(/Leaving · (.+)\.$/)?.[1] ?? ''
    onMovement?.(reviewedEntering, reviewedLeaving.split(', '))
    expect(reviewedLeaving).toBeTruthy()
    if (leaving) expect(reviewedLeaving).toBe(leaving)
    const apply = screen.queryByRole('button', { name: 'Apply reviewed correction' })
    const reissue = screen.queryByRole('button', { name: 'Apply correction and reissue assignments' })
    expect(harness.lastCorrection).toBeTruthy()
    const reissueCase = () => fetch('/api/tournament/' + tournamentId + '/season-recovery', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resolve', caseId: harness.lastCorrection, outcome: 'reissue', reason: 'Confirmed the revised box.' }),
    })
    if (staff) {
      harness.viewer = staff
      try { expect((await reissueCase()).status).toBe(404) }
      finally { harness.viewer = owner }
    }
    if (staleCorrection) {
      const restore = await staleCorrection()
      try {
        const response = await reissueCase()
        expect(response.status).toBe(409)
        expect(await response.json()).toMatchObject({ error: expect.stringContaining('category totals changed since review') })
      } finally { await restore() }
    }
    if (resolution === 'retain') {
      expect(await screen.findByText(/a draft pick has already been saved/)).toBeTruthy()
      expect(reissue).toBeNull()
      expect(apply).toBeNull()
      expect((await reissueCase()).status).toBe(409)
    }
    const button = resolution === 'reissue' ? reissue : resolution === 'retain'
      ? screen.getByRole('button', { name: 'Keep saved outcome and release hold' }) : apply
    expect(button).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Reason for resolution'), { target: { value: 'Confirmed the revised box and reviewed the draft assignments.' } })
    await click(button!)
    await screen.findByText(resolution === 'reissue' ? /Correction applied. The worker/ : /Resolution saved/)
    await waitFor(() => expect(screen.queryByText(/Owner review pending/)).toBeNull())
    if (resolution === 'reissue') expect(await (await reissueCase()).json()).toMatchObject({ reused: true })
    if (resolution === 'retain') {
      await click(await screen.findByRole('button', { name: 'Resume 2 drafts from this case' }))
      await screen.findByText('Resumed 2 drafts.')
    }
  })
  return reviewedLeaving
}

export async function verifyFixtureCorrectedStandings(
  tournamentId: string, owner: string, at: Date, reportId: string, entering: string, leaving: string, correctedScore: number, roto = false,
) {
  await throughTournamentHub(tournamentId, owner, at, async ({ screen, within }) => {
    const report = screen.getByRole('region', { name: 'Standings report archive' })
    expect(await within(report).findByText('This is the approved correction to a finalized report.')).toBeTruthy()
    expect(within(report).getByRole('combobox', { name: 'Report version' })).toHaveProperty('value', reportId)
    const table = within(report).getByRole('table')
    expect(within(table).getAllByRole('rowheader')).toHaveLength(36)
    const inRow = within(table).getByRole('rowheader', { name: entering }).closest('tr')!
    const outRow = within(table).getByRole('rowheader', { name: leaving }).closest('tr')!
    expect(inRow.cells[roto ? 4 : 5]!.textContent?.split(' / ')[0]).toBe(String(correctedScore))
    expect(inRow.cells[roto ? 5 : 7]!.textContent).toMatch(/^Advanced/)
    expect(outRow.cells[roto ? 5 : 7]!.textContent).toMatch(/^Eliminated/)
    expect(within(inRow).getByRole('rowheader').querySelector('img')).toBeTruthy()
    expect(within(report).getByText('League chat delivery · 3/3 rooms')).toBeTruthy()
  }, undefined, reportId)
}

export async function verifyFixtureChampionReport(tournamentId: string, owner: string, at: Date, reportId: string,
  winner: { manager: string; pointsFor: number | null; pointsAgainst: number | null }, runnerUp: string) {
  await throughTournamentHub(tournamentId, owner, at, async ({ screen, within }) => {
    const report = screen.getByRole('region', { name: 'Standings report archive' })
    expect(await within(report).findByRole('combobox', { name: 'Report version' })).toHaveProperty('value', reportId)
    const table = within(report).getByRole('table')
    expect(within(table).getAllByRole('rowheader')).toHaveLength(12)
    const champion = within(table).getByRole('rowheader', { name: winner.manager }).closest('tr')!
    const second = within(table).getByRole('rowheader', { name: runnerUp }).closest('tr')!
    expect(champion.cells[0]!.textContent).toMatch(/^1(?: |$)/)
    expect(champion.cells[6]!.textContent).toBe(winner.pointsFor + ' / ' + winner.pointsAgainst)
    expect(champion.cells[7]!.textContent).toBe('ChampionChampionship tiebreaker')
    expect(second.cells[7]!.textContent).toMatch(/^Eliminated/)
    expect(within(report).getByText('League chat delivery · 1/1 rooms')).toBeTruthy()
  }, undefined, reportId)
}
