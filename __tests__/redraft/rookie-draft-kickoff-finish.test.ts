import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * A dynasty rookie draft nobody finished must not strand the season: once week 1 has arrived the
 * roller starts it (if needed) and fills it by Auto-pick. These pin when it acts, when it leaves a
 * draft alone, and that every refusal comes back as a hold reason for the cron's telemetry.
 */

type Session = {
  id: string
  status: string
  draftType: string
  createdAt: Date
  startedAt: Date | null
  updatedAt: Date
  sleeperDraftId: string | null
  sessionKind: string
}

const db = vi.hoisted(() => ({
  session: null as null | Record<string, unknown>,
  lastPick: null as null | { createdAt: Date },
  league: { lifecycleMetadata: {} as Record<string, unknown>, userId: 'commish' as string | null, name: 'Dynasty One' },
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftSession: { findFirst: vi.fn(async () => db.session) },
    draftPick: { findFirst: vi.fn(async () => db.lastPick) },
    league: {
      findUnique: vi.fn(async () => db.league),
      update: vi.fn(async (args: { data: { lifecycleMetadata: Record<string, unknown> } }) => {
        db.league.lifecycleMetadata = args.data.lifecycleMetadata
      }),
    },
  },
}))

import {
  decideKickoffDraftFinish,
  finishOpenRookieDraftAtKickoff,
  warnOpenRookieDraftBeforeKickoff,
  KICKOFF_DRAFT_GRACE_MS,
  KICKOFF_DRAFT_IDLE_MS,
  ROOKIE_DRAFT_KICKOFF_AUTOFINISH_METADATA_KEY,
  type FinishRookieDraftDeps,
} from '@/lib/redraft/offseason/finishRookieDraftAtKickoff'

const NOW = new Date('2027-09-10T12:00:00Z')
const LONG_AGO = new Date('2027-05-01T00:00:00Z')

function session(over: Partial<Session> = {}): Session {
  return { id: 'D1', status: 'pre_draft', draftType: 'snake', createdAt: LONG_AGO, startedAt: null, updatedAt: LONG_AGO, sleeperDraftId: null, sessionKind: 'live', ...over }
}

function deps(over: Partial<FinishRookieDraftDeps> = {}): FinishRookieDraftDeps {
  return {
    startDraft: vi.fn(async () => ({ started: true, reason: null })),
    resumeDraft: vi.fn(async () => true),
    fillBoard: vi.fn(async () => ({ picks: 48, completed: true, stopped: 'board_full' })),
    runAuction: vi.fn(async () => ({ completed: true, lots: 36, filled: 36, total: 36, stopped: 'completed' })),
    notify: vi.fn(async () => ({})),
    announce: vi.fn(async () => ({})),
    ...over,
  }
}

const input = { leagueId: 'L', season: { id: 'y2', season: 2027 }, now: NOW }

beforeEach(() => {
  db.session = session()
  db.lastPick = null
  db.league = { lifecycleMetadata: {}, userId: 'commish', name: 'Dynasty One' }
})

describe('decideKickoffDraftFinish', () => {
  const base = { id: 'D1', draftType: 'snake', createdAt: LONG_AGO, startedAt: null, updatedAt: LONG_AGO, lastPickAt: null, mirrored: false }

  it('finishes a draft that was never started', () => {
    expect(decideKickoffDraftFinish({ ...base, status: 'pre_draft' }, NOW, false)).toEqual({ action: 'finish' })
  })

  it('gives a draft created in the last two days that long first (the kickoff guard creates one at week 1)', () => {
    const createdAt = new Date(NOW.getTime() - KICKOFF_DRAFT_GRACE_MS + 60_000)
    const d = decideKickoffDraftFinish({ ...base, status: 'pre_draft', createdAt }, NOW, false)
    expect(d).toMatchObject({ action: 'wait' })
    expect((d as { detail: string }).detail).toMatch(/^ROOKIE_DRAFT_GRACE_UNTIL:/)
    expect(decideKickoffDraftFinish({ ...base, status: 'pre_draft', createdAt: new Date(NOW.getTime() - KICKOFF_DRAFT_GRACE_MS) }, NOW, false)).toEqual({ action: 'finish' })
  })

  it('leaves a draft people are picking in, and finishes one nobody has picked in for a day', () => {
    const startedAt = new Date(NOW.getTime() - 5 * KICKOFF_DRAFT_IDLE_MS)
    const live = { ...base, status: 'in_progress', startedAt, lastPickAt: new Date(NOW.getTime() - 60 * 60 * 1000) }
    expect(decideKickoffDraftFinish(live, NOW, false)).toEqual({ action: 'wait', detail: 'ROOKIE_DRAFT_IN_PROGRESS' })
    const stuck = { ...live, lastPickAt: new Date(NOW.getTime() - KICKOFF_DRAFT_IDLE_MS) }
    expect(decideKickoffDraftFinish(stuck, NOW, false)).toEqual({ action: 'finish' })
  })

  it('a paused draft is left for a day from the pause, then finished', () => {
    const paused = { ...base, status: 'paused', startedAt: LONG_AGO, updatedAt: new Date(NOW.getTime() - 60_000) }
    expect(decideKickoffDraftFinish(paused, NOW, false)).toEqual({ action: 'wait', detail: 'ROOKIE_DRAFT_PAUSED' })
    expect(decideKickoffDraftFinish({ ...paused, updatedAt: LONG_AGO }, NOW, false)).toEqual({ action: 'finish' })
  })

  it('a draft already claimed keeps being finished even though the roller itself just picked in it', () => {
    const justPicked = { ...base, status: 'in_progress', startedAt: NOW, lastPickAt: NOW }
    expect(decideKickoffDraftFinish(justPicked, NOW, true)).toEqual({ action: 'finish' })
  })

  // Changed 2026-12-03: an auction used to be held for its commissioner (ROOKIE_DRAFT_AUCTION_NEEDS_COMMISSIONER),
  // which stalled the season forever if nobody ran it. It is now finished like any other draft.
  it('finishes an auction like any other draft, and never touches a mirrored draft', () => {
    expect(decideKickoffDraftFinish({ ...base, status: 'pre_draft', draftType: 'auction' }, NOW, false)).toEqual({ action: 'finish' })
    expect(decideKickoffDraftFinish({ ...base, status: 'pre_draft', mirrored: true }, NOW, true)).toMatchObject({ action: 'wait', detail: 'ROOKIE_DRAFT_MIRRORED' })
  })
})

describe('finishOpenRookieDraftAtKickoff', () => {
  it('🛑 an auction rookie draft is started and run to the end through the auction engine, not held', async () => {
    db.session = session({ draftType: 'auction' })
    const d = deps()
    expect(await finishOpenRookieDraftAtKickoff(input, d)).toEqual({ completed: true, detail: 'rookie_draft_auction_autocompleted' })
    expect(d.startDraft).toHaveBeenCalledWith('L', NOW)
    expect(d.runAuction).toHaveBeenCalledWith('L', expect.objectContaining({ deadlineAt: expect.any(Number) }))
    expect(d.fillBoard).not.toHaveBeenCalled()
    expect(JSON.stringify((d.announce as ReturnType<typeof vi.fn>).mock.calls)).toContain('bids')
  })

  it('an auction that does not finish in one run reports its progress, and the next run carries on', async () => {
    db.session = session({ draftType: 'auction' })
    const d = deps({ runAuction: vi.fn(async () => ({ completed: false, lots: 14, filled: 14, total: 36, stopped: 'time_budget' })) })
    expect(await finishOpenRookieDraftAtKickoff(input, d)).toEqual({ completed: false, detail: 'ROOKIE_DRAFT_AUCTION:time_budget:14:14/36' })

    db.session = session({ draftType: 'auction', status: 'in_progress', startedAt: NOW })
    db.lastPick = { createdAt: NOW }
    const again = deps()
    expect(await finishOpenRookieDraftAtKickoff(input, again)).toEqual({ completed: true, detail: 'rookie_draft_auction_autocompleted' })
    expect(again.startDraft).not.toHaveBeenCalled()
    expect(again.runAuction).toHaveBeenCalledTimes(1)
  })

  it('starts a draft nobody started, fills it, claims it and tells the league once', async () => {
    const d = deps()
    const out = await finishOpenRookieDraftAtKickoff(input, d)
    expect(out).toEqual({ completed: true, detail: 'rookie_draft_autopicked' })
    expect(d.startDraft).toHaveBeenCalledWith('L', NOW)
    expect(d.fillBoard).toHaveBeenCalledWith('L', expect.objectContaining({ force: true }))
    expect(db.league.lifecycleMetadata[ROOKIE_DRAFT_KICKOFF_AUTOFINISH_METADATA_KEY]).toMatchObject({ seasonId: 'y2', sessionId: 'D1', fromStatus: 'pre_draft' })
    expect(d.announce).toHaveBeenCalledTimes(1)
    expect(d.notify).toHaveBeenCalledWith(expect.objectContaining({ userIds: ['commish'], category: 'commissioner_alerts' }))
    // No em dashes in anything a member reads.
    for (const call of [...(d.announce as ReturnType<typeof vi.fn>).mock.calls, ...(d.notify as ReturnType<typeof vi.fn>).mock.calls]) {
      expect(JSON.stringify(call)).not.toContain('—')
    }
  })

  it('a board bigger than one run is reported as held, and the next run continues without re-announcing', async () => {
    const d = deps({ fillBoard: vi.fn(async () => ({ picks: 20, completed: false, stopped: 'budget' })) })
    expect(await finishOpenRookieDraftAtKickoff(input, d)).toEqual({ completed: false, detail: 'ROOKIE_DRAFT_AUTOPICK:budget:20' })

    // Next hour: the draft is in progress and the roller picked in it a moment ago. Still claimed.
    db.session = session({ status: 'in_progress', startedAt: NOW })
    db.lastPick = { createdAt: NOW }
    const again = deps()
    expect(await finishOpenRookieDraftAtKickoff(input, again)).toEqual({ completed: true, detail: 'rookie_draft_autopicked' })
    expect(again.startDraft).not.toHaveBeenCalled()
    expect(again.announce).not.toHaveBeenCalled()
    expect(again.notify).not.toHaveBeenCalled()
  })

  it('a start the engine refuses is a hold reason, and nothing is picked', async () => {
    const d = deps({ startDraft: vi.fn(async () => ({ started: false, reason: 'pool_not_ready' })) })
    expect(await finishOpenRookieDraftAtKickoff(input, d)).toEqual({ completed: false, detail: 'ROOKIE_DRAFT_AUTOSTART_REFUSED:pool_not_ready' })
    expect(d.fillBoard).not.toHaveBeenCalled()
  })

  it('resumes a draft paused for over a day before filling it', async () => {
    db.session = session({ status: 'paused', startedAt: LONG_AGO })
    const d = deps()
    expect((await finishOpenRookieDraftAtKickoff(input, d)).completed).toBe(true)
    expect(d.resumeDraft).toHaveBeenCalledWith('L')
    expect(d.startDraft).not.toHaveBeenCalled()
  })

  it('leaves a live draft alone: no claim, no start, no pick', async () => {
    db.session = session({ status: 'in_progress', startedAt: new Date(NOW.getTime() - 3_600_000) })
    db.lastPick = { createdAt: new Date(NOW.getTime() - 600_000) }
    const d = deps()
    expect(await finishOpenRookieDraftAtKickoff(input, d)).toEqual({ completed: false, detail: 'ROOKIE_DRAFT_IN_PROGRESS' })
    expect(d.fillBoard).not.toHaveBeenCalled()
    expect(db.league.lifecycleMetadata).toEqual({})
  })

  it('then finishes the devy draft the rookie draft opened, with no two days of its own', async () => {
    const devyDraft = { ...session({ id: 'D2', createdAt: NOW, updatedAt: NOW }), draftModeLabel: 'college', devyConfig: { enabled: true, annualSeason: 2027 }, c2cConfig: null }
    const d = deps({ fillBoard: vi.fn(async () => { db.session = db.session!.id === 'D1' ? devyDraft : { ...devyDraft, status: 'completed' }; return { picks: 24, completed: true, stopped: 'board_full' } }) })
    expect(await finishOpenRookieDraftAtKickoff(input, d)).toEqual({ completed: true, detail: 'rookie_draft_autopicked' })
    expect(d.fillBoard).toHaveBeenCalledTimes(2)
    expect(db.league.lifecycleMetadata[ROOKIE_DRAFT_KICKOFF_AUTOFINISH_METADATA_KEY]).toMatchObject({ seasonId: 'y2', sessionId: 'D2' })
    const titles = (d.announce as ReturnType<typeof vi.fn>).mock.calls.map(([e]) => e.title)
    expect(titles).toEqual(['The 2027 rookie draft is being finished by Auto-pick', 'The 2027 devy draft is being finished by Auto-pick'])
  })

  it('a yearly college draft still open at week 1 is named for what it is, and gets its two days', async () => {
    db.session = { ...session({ createdAt: new Date(NOW.getTime() - 60_000) }), draftModeLabel: 'college', devyConfig: null, c2cConfig: { enabled: true, annualSeason: 2027 } }
    expect((await finishOpenRookieDraftAtKickoff(input, deps())).detail).toMatch(/^ROOKIE_DRAFT_GRACE_UNTIL:/)
    const notify = vi.fn(async () => ({}))
    expect(await warnOpenRookieDraftBeforeKickoff(input, { notify })).toBe(true)
    expect(JSON.stringify(notify.mock.calls[0])).toContain('finish the 2027 college draft before week 1')
  })

  it('a draft that completed in the meantime is reported complete', async () => {
    db.session = session({ status: 'completed' })
    const d = deps()
    expect(await finishOpenRookieDraftAtKickoff(input, d)).toEqual({ completed: true, detail: 'rookie_draft' })
    expect(d.fillBoard).not.toHaveBeenCalled()
  })
})

describe('warnOpenRookieDraftBeforeKickoff', () => {
  it('tells the commissioner once per season', async () => {
    const notify = vi.fn(async () => ({}))
    expect(await warnOpenRookieDraftBeforeKickoff(input, { notify })).toBe(true)
    expect(await warnOpenRookieDraftBeforeKickoff(input, { notify })).toBe(false)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(notify.mock.calls[0])).toContain('Auto-pick')
    expect(JSON.stringify(notify.mock.calls[0])).not.toContain('—')
  })

  it('stays quiet when the calendar opened the draft: that announcement already said so', async () => {
    db.league.lifecycleMetadata = { rookieDraftAutoOpened: { seasonId: 'y2' } }
    const notify = vi.fn(async () => ({}))
    expect(await warnOpenRookieDraftBeforeKickoff(input, { notify })).toBe(false)
    expect(notify).not.toHaveBeenCalled()
  })
})
