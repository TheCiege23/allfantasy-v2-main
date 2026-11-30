/**
 * "Let Chimmy pick" and the commissioner's per-team switch for native AutoSubs, owner's decisions 2026-11-30.
 * Before: AutoSubs swapped only a backup the manager named for that slot ahead of time; a starter ruled OUT with no
 * backup named stayed in the lineup. And the commissioner's only control was the whole league on or off.
 * Now a manager may let Chimmy pick — the healthy, slot-eligible bench player with the best projection under the
 * league's scoring who plays that day — through the same guarded save; a named backup always wins; and the
 * commissioner can switch AutoSubs off for one team.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  league: vi.fn(), rosters: vi.fn(), roster: vi.fn(), audit: vi.fn(), assignment: vi.fn(), players: vi.fn(), lock: vi.fn(),
  persist: vi.fn(), chopped: vi.fn(), swap: vi.fn(), plan: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: vi.fn(async () => {}) }))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique: m.league }, roster: { findMany: m.rosters, findUnique: m.roster }, automationAuditLog: { findUnique: m.audit } } }))
vi.mock('@/lib/core-app/teamPreferenceStore', () => ({ readTeamPreference: m.assignment }))
vi.mock('@/lib/player-identity/findSportsPlayerByLeagueId', () => ({ findSportsPlayersForLeague: m.players }))
vi.mock('@/lib/autocoach/playerGameLock', () => ({ getPlayerGameLockStateForAutoCoach: m.lock }))
vi.mock('@/lib/roster-lineup-engine/lineupService', () => ({ persistRosterLineupWithEngine: m.persist }))
vi.mock('@/lib/guillotine/guillotineGuard', () => ({ isRosterChopped: m.chopped }))
vi.mock('@/lib/lineup-automation/aiSwapPolicy', () => ({ aiSwapAllowedForTeam: m.swap }))
vi.mock('@/lib/core-app/nativeAutoSubsChimmyPlan', () => ({ chimmyPicksAvailable: (s: string) => ['NBA', 'NHL', 'MLB'].includes(s), planChimmyBackups: m.plan }))

import { runNativeAutoSubsForLeague } from '@/lib/core-app/nativeAutoSubs'
import { chooseChimmyBackup, type ChimmyCandidate } from '@/lib/core-app/nativeAutoSubsChimmyPick'
import { autoSubsSlotEligible, autoSubsSlotLabels, nativeAutoSubsBlocked, nativeAutoSubsKey } from '@/lib/core-app/nativeAutoSubsPolicy'
import { nativeAutoSubsSlotHold } from '@/lib/core-app/nativeAutoSubsAssessmentPolicy'

const NOW = Date.parse('2026-11-30T20:00:00Z')
const tonight = new Date('2026-12-01T00:30:00Z') // 7:30pm Eastern, Nov 30
const tomorrow = new Date('2026-12-02T00:30:00Z')
const cand = (id: string, over: Partial<ChimmyCandidate> = {}): ChimmyCandidate => ({
  rosterPlayerId: id, position: 'G', status: 'ACTIVE', source: 'rolling_insights', fetchedAt: new Date(NOW - 60_000), expiresAt: new Date(NOW + 3_600_000),
  perGame: 20, game: { scheduleKnown: true, lockedBecauseGameStarted: false, nextKickoffUtc: tonight }, ...over,
})
const choose = (candidates: ChimmyCandidate[], over: Partial<Parameters<typeof chooseChimmyBackup>[0]> = {}) =>
  chooseChimmyBackup({ slotLabel: 'G', sport: 'NBA', outGameAt: tonight, dailyLineup: true, candidates, taken: new Set(), now: NOW, ...over })

describe('Chimmy’s choice', () => {
  it('the best projection among healthy, eligible bench players who play that day', () => {
    expect(choose([cand('low', { perGame: 12 }), cand('high', { perGame: 31 }), cand('mid', { perGame: 24 })])).toBe('high')
  })
  it('skips the injured, the ineligible, the stale, the unprojected, the started and those already used', () => {
    expect(choose([
      cand('hurt', { perGame: 50, status: 'OUT' }),
      cand('center', { perGame: 49, position: 'C' }),
      cand('stale', { perGame: 48, fetchedAt: new Date(NOW - 3_600_000) }),
      cand('noProj', { perGame: null }),
      cand('started', { perGame: 47, game: { scheduleKnown: true, lockedBecauseGameStarted: true, nextKickoffUtc: tonight } }),
      cand('used', { perGame: 46 }),
      cand('ok', { perGame: 10 }),
    ], { taken: new Set(['used']) })).toBe('ok')
  })
  it('in a daily-lineup league, a bench player who does not play that day is not a pick', () => {
    expect(choose([cand('offDay', { perGame: 40, game: { scheduleKnown: true, lockedBecauseGameStarted: false, nextKickoffUtc: tomorrow } })])).toBeNull()
    expect(choose([cand('offDay', { perGame: 40, game: { scheduleKnown: true, lockedBecauseGameStarted: false, nextKickoffUtc: tomorrow } })], { dailyLineup: false })).toBe('offDay')
  })
})

describe('🛑 slot eligibility, which made AutoSubs NFL-single-slot only', () => {
  it('knows the sport: an NBA guard fills a G slot', () => {
    expect(autoSubsSlotEligible('NBA', 'G', 'PG')).toBe(true)
    expect(autoSubsSlotEligible('NBA', 'G', 'C')).toBe(false)
  })
  it('a numbered slot is its position: RB2 takes an RB', () => {
    expect(autoSubsSlotEligible('NFL', 'RB2', 'RB')).toBe(true)
    expect(autoSubsSlotEligible('NFL', 'RB2', 'QB')).toBe(false)
  })
  it('a slot named for a position takes that position in any sport (an NHL D slot takes a D)', () => {
    expect(autoSubsSlotEligible('NHL', 'D', 'D')).toBe(true)
    expect(autoSubsSlotEligible('NHL', 'D', 'C')).toBe(false)
  })
  it('a native daily roster stores no slot names: its slots are its starters’ positions, as the lineup screen shows', () => {
    expect(autoSubsSlotLabels([], null, ['C', 'PG'])).toEqual(['C', 'PG'])
    expect(autoSubsSlotLabels(['QB', 'RB1'], null, ['QB', 'RB'])).toEqual(['QB', 'RB1'])
  })
  it('the hold check that gates every swap now passes an NBA backup in a numbered or sport slot', () => {
    const ev = (status: string, position: string) => ({ status, position, source: 'rolling_insights', fetchedAt: new Date(NOW - 60_000), expiresAt: new Date(NOW + 3_600_000) })
    expect(nativeAutoSubsSlotHold({ out: ev('OUT', 'SG'), into: ev('ACTIVE', 'PG'), onBench: true, slotLabel: 'G', now: NOW, sport: 'NBA' })).toBeNull()
  })
})

describe('the commissioner’s per-team switch', () => {
  it('reads the league setting', () => {
    expect(nativeAutoSubsBlocked({ nativeAutoSubsBlockedRosterIds: ['R'] }, 'R')).toBe(true)
    expect(nativeAutoSubsBlocked({ nativeAutoSubsBlockedRosterIds: ['X'] }, 'R')).toBe(false)
    expect(nativeAutoSubsBlocked(null, 'R')).toBe(false)
  })
})

const pd = { starters: ['a'], players: ['a', 'b', 'c'], lineup_sections: { starters: [{ id: 'a', position: 'G' }], bench: [{ id: 'b', position: 'G' }, { id: 'c', position: 'G' }] } }
const player = (id: string) => [id, { id, sport: 'NBA', externalId: id, name: id.toUpperCase(), position: 'G', team: id, source: 'rolling_insights', status: id === 'a' ? 'OUT' : 'ACTIVE', fetchedAt: new Date(), expiresAt: new Date(Date.now() + 3_600_000) }] as const

describe('the sweep', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.league.mockResolvedValue({ id: 'L', name: 'Hoops', platform: 'native', sport: 'NBA', status: 'active', season: 2026, starters: ['G'], settings: { currentWeek: 6, nativeAutoSubsEnabled: true } })
    m.rosters.mockResolvedValue([{ id: 'R', platformUserId: 'owner', playerData: pd }])
    m.assignment.mockResolvedValue({ enabled: true, version: 3, starters: ['a'], backups: {}, chimmyPicks: true })
    m.players.mockResolvedValue(new Map(['a', 'b', 'c'].map(player)))
    m.lock.mockResolvedValue({ scheduleKnown: true, lockedBecauseGameStarted: false, nextKickoffUtc: new Date(Date.now() + 3_600_000) })
    m.audit.mockResolvedValue(null)
    m.chopped.mockResolvedValue(false)
    m.persist.mockResolvedValue({ ok: true })
    m.swap.mockResolvedValue({ allowed: true, reason: 'owner_opted_in' })
    m.plan.mockResolvedValue({ 0: 'c' })
    m.roster.mockResolvedValue({ playerData: { starters: ['c'], players: ['a', 'b', 'c'], lineup_sections: { starters: [{ id: 'c', position: 'G' }], bench: [{ id: 'a', position: 'G' }, { id: 'b', position: 'G' }] } } })
  })

  it('a starter ruled OUT with no backup named gets Chimmy’s pick, saved through the same guarded path and labelled as Chimmy’s', async () => {
    expect(await runNativeAutoSubsForLeague('L')).toMatchObject([{ applied: true, reason: 'saved_and_verified' }])
    expect(m.plan).toHaveBeenCalledWith(expect.objectContaining({ starters: ['a'], benchIds: ['b', 'c'], manualBackups: {} }))
    const call = m.persist.mock.calls[0]![0]
    expect(call.automationAudit.message).toBe("A (OUT) → C; Chimmy's pick (best projection on your bench) in G.")
    expect(call.automationAudit.metadata).toMatchObject({ pickedBy: 'chimmy', playerOutId: 'a', playerInId: 'c' })
  })

  it('a backup the manager named wins over Chimmy’s pick for the same slot', async () => {
    m.assignment.mockResolvedValue({ enabled: true, version: 3, starters: ['a'], backups: { 0: 'b' }, chimmyPicks: true })
    m.roster.mockResolvedValue({ playerData: { lineup_sections: { starters: [{ id: 'b' }], bench: [{ id: 'a' }, { id: 'c' }] } } })
    await runNativeAutoSubsForLeague('L')
    expect(m.persist.mock.calls[0]![0].automationAudit.metadata).toMatchObject({ pickedBy: 'owner', playerInId: 'b' })
  })

  it('the save refuses a Chimmy pick if the manager turned “Let Chimmy pick” off meanwhile', async () => {
    let check: ((tx: unknown) => Promise<void>) | undefined
    m.persist.mockImplementation(async (input: { transactionCheck: (tx: unknown) => Promise<void> }) => { check = input.transactionCheck; return { ok: true } })
    await runNativeAutoSubsForLeague('L')
    const players = (await m.players.mock.results[0]!.value) as Map<string, Record<string, unknown>>
    const key = nativeAutoSubsKey('L', 'R', 2026, 6)
    const tx = {
      $queryRaw: vi.fn(async () => []), $executeRaw: vi.fn(async () => 1),
      league: { findUnique: vi.fn(async () => ({})) },
      // The manager turned "Let Chimmy pick" OFF after the sweep read the assignment.
      userProfile: { findUnique: vi.fn(async () => ({ corePreferences: { [key]: { enabled: true, version: 3, starters: ['a'], backups: {}, chimmyPicks: false } } })) },
      sportsPlayer: { findMany: vi.fn(async () => [players.get('a'), players.get('c')]) },
    }
    await expect(check!(tx)).rejects.toThrow('AUTOSUB_AUTHORIZATION_CHANGED')
  })

  it('CONTROL: without “Let Chimmy pick”, a slot with no backup is left alone, as before', async () => {
    m.assignment.mockResolvedValue({ enabled: true, version: 3, starters: ['a'], backups: {} })
    await runNativeAutoSubsForLeague('L')
    expect(m.plan).not.toHaveBeenCalled()
    expect(m.persist).not.toHaveBeenCalled()
  })

  it('a team the commissioner switched off is skipped, with that reason', async () => {
    m.league.mockResolvedValue({ id: 'L', platform: 'native', sport: 'NBA', status: 'active', season: 2026, starters: ['G'], settings: { currentWeek: 6, nativeAutoSubsEnabled: true, nativeAutoSubsBlockedRosterIds: ['R'] } })
    expect(await runNativeAutoSubsForLeague('L')).toEqual([{ rosterId: 'R', applied: false, reason: 'commissioner_disabled' }])
    expect(m.persist).not.toHaveBeenCalled()
  })
})

describe('the routes', () => {
  it('the manager route saves “Let Chimmy pick” and allows it with no backup named; refuses a team switched off', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('app/api/core/native-auto-subs/route.ts', 'utf8')
    expect(src).toMatch(/\(body\.enabled && !Object\.keys\(backups\)\.length && !chimmyPicks\)/)
    expect(src).toMatch(/\{enabled:body\.enabled,backups,starters:native\.starterIds,chimmyPicks\}/)
    expect(src).toMatch(/if\(body\.enabled===true&&blocked\)return/)
  })
  it('the commissioner route toggles one team atomically and audits it', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('app/api/core/native-auto-subs/commissioner/route.ts', 'utf8')
    expect(src).toMatch(/actionType:'native_autosubs\.team_policy_changed'/)
    expect(src).toMatch(/NOT COALESCE\(settings->\$\{NATIVE_AUTOSUBS_BLOCKED_KEY\},'\[\]'::jsonb\) \? \$\{rosterId\}/)
  })
})
