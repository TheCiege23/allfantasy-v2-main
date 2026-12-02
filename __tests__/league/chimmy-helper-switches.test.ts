/**
 * The five commissioner "Chimmy helpers" switches: the helper that reads them, and one server gate
 * per switch. Before this they were saved and nothing obeyed them.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  leagueFindUnique: vi.fn(),
  afPro: vi.fn(async () => false),
  claude: vi.fn(async () => ({ shortTerm: 's', longTerm: 'l', advice: 'Chimmy says take it.' })),
}))

vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique: m.leagueFindUnique } } }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: 'u1' } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))

// Everything a gated route does BEFORE the gate says yes; what comes after is stubbed out.
vi.mock('@/lib/league/viewerTeams', () => ({
  requestedRosterIdFrom: () => null,
  resolveActingRoster: async () => ({ ok: true, rosterId: 'r1' }),
  resolveViewingRoster: async () => null,
}))
vi.mock('@/lib/entitlements/afAccess', () => ({ getUserAfProStatus: m.afPro }))
vi.mock('@/lib/waivers/chimmyBidHelp', () => ({ suggestBidRange: () => ({ ok: false, note: '' }) }))
vi.mock('@/lib/ai/league-settings-ai/access', () => ({
  assertLeagueAccess: async (id: string) => ({ id, name: 'League', sport: 'NFL', platform: 'allfantasy' }),
}))
vi.mock('@/lib/ai/league-settings-ai/claude', () => ({ callClaudeJson: m.claude }))
vi.mock('@/lib/ai-protection/costGate', () => ({ aiCostGate: async () => null }))
vi.mock('@/lib/league/buildLeagueContext', () => ({ buildLeagueContext: async () => '' }))
vi.mock('@/lib/decision-os/trade/evaluateTrade', () => ({ evaluateTrade: async () => ({}) }))
vi.mock('@/lib/decision-os/trade/receiptViews', () => ({
  receiptGradeFields: () => ({ grade: 'B', partnerGrade: 'C', gradeLabel: 'Fair', recommendation: null }),
}))
vi.mock('@/lib/decision-os/trade/tradeGradeInputs', () => ({ gradeInputsFromAssetLabels: async () => [] }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: async () => ({ isMember: true }) }))
vi.mock('@/lib/ai-matchup-engine/runStartSitAiEngine', () => ({ runStartSitAiEngine: vi.fn() }))
vi.mock('@/lib/roster-legality/loadLegalityEvaluationContext', () => ({ evaluateLegalityForPersistedRoster: vi.fn() }))
vi.mock('@/lib/scoring-defaults/LeagueScoringConfigResolver', () => ({ buildLeagueScoringContextForAi: async () => null }))
vi.mock('@/lib/sports-evidence/gates', () => ({ isSportsDataEnabled: () => false }))
vi.mock('@/lib/sports-evidence/lineupIntegration', () => ({
  CertifiedLineupIntegrationService: class {},
  extractPlayerRefs: () => [],
}))
vi.mock('@/lib/analytics/recordAnalyticsEvent', () => ({ recordProductEvent: vi.fn() }))
vi.mock('@/lib/live-draft-engine/auth', () => ({
  canAccessLeagueDraft: async () => true,
  getCurrentUserRosterIdForLeague: async () => 'r1',
}))
vi.mock('@/lib/live-draft-engine/DraftSessionService', () => ({ buildSessionSnapshot: async () => null }))
vi.mock('@/lib/shared-services/draft/DraftContextAssembler', () => ({ buildDraftDecisionContext: vi.fn() }))
vi.mock('@/lib/shared-services/draft/auctionDecision', () => ({ buildAuctionDecision: vi.fn() }))
vi.mock('@/lib/shared-services/draft/pickDecision', () => ({ decideDraftPickForRoster: vi.fn() }))
vi.mock('@/lib/shared-services/draft/recommendationRecorder', () => ({ scheduleDraftRecommendationRecord: vi.fn() }))
vi.mock('@/lib/competitive-edge/liveDraftManagers', () => ({ loadManagersAhead: vi.fn() }))

import {
  CHIMMY_HELPER_CHOICES_SETTINGS_KEY,
  CHIMMY_HELPER_OFF_MESSAGE,
  CHIMMY_HELPER_OFF_MESSAGE_ES,
  chimmyHelperForChatTurn,
  chimmyHelperOffResponse,
  getChimmyHelperSwitches,
  isChimmyHelperOffPayload,
  isChimmyHelperOn,
  readChimmyHelperSettings,
  resolveChimmyHelperSwitches,
  withChimmyHelperChoices,
} from '@/lib/league/chimmyHelperSwitches'
import { commissionerLeagueFieldsFromRow } from '@/lib/league/commissioner-league-patch'

const ALL_ON = { chimmy: true, waiver: true, trade: true, lineup: true, draft: true }
/** A league nobody has touched: the schema defaults (master true, the four `false`). */
const UNTOUCHED = {
  aiChimmyEnabled: true,
  aiWaiverSuggestions: false,
  aiTradeAnalysis: false,
  aiLineupHelp: false,
  aiDraftRecs: false,
  settings: {},
}
const chose = (...columns: string[]) => ({ [CHIMMY_HELPER_CHOICES_SETTINGS_KEY]: columns })

function leagueRow(row: Record<string, unknown> | null) {
  m.leagueFindUnique.mockResolvedValue(row)
}
const params = { params: Promise.resolve({ leagueId: 'L1' }) }
const post = (url: string, body: unknown) =>
  new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

beforeEach(() => {
  m.leagueFindUnique.mockReset()
  m.afPro.mockResolvedValue(false)
  m.claude.mockClear()
})

describe('resolveChimmyHelperSwitches', () => {
  it('is all on with no row, and with null columns', () => {
    expect(resolveChimmyHelperSwitches(null)).toEqual(ALL_ON)
    expect(resolveChimmyHelperSwitches({})).toEqual(ALL_ON)
    expect(
      resolveChimmyHelperSwitches({ aiChimmyEnabled: null, aiWaiverSuggestions: null, aiTradeAnalysis: null, aiLineupHelp: null, aiDraftRecs: null }),
    ).toEqual(ALL_ON)
  })

  it('reads an untouched league (the schema default false in the four columns) as all on', () => {
    expect(resolveChimmyHelperSwitches(UNTOUCHED)).toEqual(ALL_ON)
  })

  it('turns one helper off only when the commissioner chose it', () => {
    const row = { ...UNTOUCHED, settings: chose('aiTradeAnalysis') }
    expect(resolveChimmyHelperSwitches(row)).toEqual({ ...ALL_ON, trade: false })
    expect(isChimmyHelperOn(row, 'trade')).toBe(false)
    expect(isChimmyHelperOn(row, 'waiver')).toBe(true)
  })

  it('a chosen column that is true is on', () => {
    expect(resolveChimmyHelperSwitches({ ...UNTOUCHED, aiDraftRecs: true, settings: chose('aiDraftRecs') }).draft).toBe(true)
  })

  it('the master switch off turns all five off', () => {
    expect(resolveChimmyHelperSwitches({ ...UNTOUCHED, aiChimmyEnabled: false })).toEqual({
      chimmy: false, waiver: false, trade: false, lineup: false, draft: false,
    })
  })

  it('the settings view keeps the four as set while the master is off', () => {
    const row = { ...UNTOUCHED, aiChimmyEnabled: false, settings: chose('aiLineupHelp') }
    expect(readChimmyHelperSettings(row)).toEqual({ ...ALL_ON, chimmy: false, lineup: false })
  })

  it('records choices without losing other settings, and ignores columns that are not helpers', () => {
    const next = withChimmyHelperChoices({ keep: 1, ...chose('aiTradeAnalysis') }, ['aiWaiverSuggestions', 'aiChimmyEnabled', 'name'])
    expect(next.keep).toBe(1)
    expect(next[CHIMMY_HELPER_CHOICES_SETTINGS_KEY]).toEqual(['aiTradeAnalysis', 'aiWaiverSuggestions'])
  })

  it('the settings screen is sent what is enforced, not the raw column default', () => {
    const untouched = commissionerLeagueFieldsFromRow(UNTOUCHED as never)
    expect([untouched.aiWaiverSuggestions, untouched.aiTradeAnalysis, untouched.aiLineupHelp, untouched.aiDraftRecs]).toEqual([true, true, true, true])
    const chosen = commissionerLeagueFieldsFromRow({ ...UNTOUCHED, settings: chose('aiWaiverSuggestions') } as never)
    expect(chosen.aiWaiverSuggestions).toBe(false)
  })
})

describe('chimmyHelperForChatTurn', () => {
  it('maps a declared topic or a plain message intent to its helper', () => {
    expect(chimmyHelperForChatTurn({ insightType: 'draft', intent: 'general' })).toBe('draft')
    expect(chimmyHelperForChatTurn({ insightType: 'waiver' })).toBe('waiver')
    expect(chimmyHelperForChatTurn({ intent: 'trade' })).toBe('trade')
    expect(chimmyHelperForChatTurn({ intent: 'roster' })).toBe('lineup')
  })

  it('never refuses a draft topic on the message read alone, and falls back to the master', () => {
    expect(chimmyHelperForChatTurn({ intent: 'draft' })).toBe('chimmy')
    expect(chimmyHelperForChatTurn({ intent: 'general' })).toBe('chimmy')
  })
})

describe('getChimmyHelperSwitches', () => {
  it('answers on without a query when there is no league', async () => {
    expect(await getChimmyHelperSwitches(null)).toEqual(ALL_ON)
    expect(await getChimmyHelperSwitches('  ')).toEqual(ALL_ON)
    expect(m.leagueFindUnique).not.toHaveBeenCalled()
  })

  it('answers on for an unknown league and for a failed read', async () => {
    leagueRow(null)
    expect(await getChimmyHelperSwitches('nope')).toEqual(ALL_ON)
    m.leagueFindUnique.mockRejectedValue(new Error('db down'))
    expect(await getChimmyHelperSwitches('L1')).toEqual(ALL_ON)
  })

  it('refuses with one plain line, in both languages, and no em dash', async () => {
    leagueRow({ ...UNTOUCHED, aiChimmyEnabled: false })
    const res = await chimmyHelperOffResponse('L1', 'chimmy')
    expect(res?.status).toBe(403)
    const body = await res!.json()
    expect(body).toMatchObject({ error: CHIMMY_HELPER_OFF_MESSAGE, code: 'chimmy_helper_off', helper: 'chimmy', details: { message: CHIMMY_HELPER_OFF_MESSAGE } })
    expect(isChimmyHelperOffPayload(body)).toBe(true)
    expect(CHIMMY_HELPER_OFF_MESSAGE).toBe('The commissioner turned this off for this league.')
    for (const copy of [CHIMMY_HELPER_OFF_MESSAGE, CHIMMY_HELPER_OFF_MESSAGE_ES]) expect(copy).not.toMatch(/[—–]/)
    expect(CHIMMY_HELPER_OFF_MESSAGE_ES.toLowerCase()).not.toContain('waiver')
  })

  it('lets the request through when the helper is on', async () => {
    leagueRow(UNTOUCHED)
    expect(await chimmyHelperOffResponse('L1', 'waiver')).toBeNull()
  })
})

describe('one server gate per switch', () => {
  it('aiWaiverSuggestions off: Chimmy bid help is refused; on, it carries on to the plan check', async () => {
    const { GET } = await import('@/app/api/waiver-wire/leagues/[leagueId]/bid-help/route')
    const req = () => new Request('http://localhost/api/waiver-wire/leagues/L1/bid-help') as never

    leagueRow({ ...UNTOUCHED, settings: chose('aiWaiverSuggestions') })
    const off = await GET(req(), params)
    expect(off.status).toBe(403)
    expect(await off.json()).toMatchObject({ code: 'chimmy_helper_off', helper: 'waiver' })

    leagueRow(UNTOUCHED)
    expect((await GET(req(), params)).status).toBe(402)
  })

  it('aiTradeAnalysis off: the grade is still returned, Chimmy does not explain it; on, Chimmy does', async () => {
    const { POST } = await import('@/app/api/ai/trade-analysis/route')
    const req = () => post('http://localhost/api/ai/trade-analysis', { leagueId: 'L1', give: [{ name: 'A' }], get: [{ name: 'B' }] })

    leagueRow({ ...UNTOUCHED, settings: chose('aiTradeAnalysis') })
    const off = await (await POST(req())).json()
    expect(off).toMatchObject({ ok: true, tradeGrade: { grade: 'B' }, shortTerm: null, advice: CHIMMY_HELPER_OFF_MESSAGE, narrativeSource: 'commissioner_off' })
    expect(m.claude).not.toHaveBeenCalled()

    leagueRow(UNTOUCHED)
    const on = await (await POST(req())).json()
    expect(on).toMatchObject({ tradeGrade: { grade: 'B' }, advice: 'Chimmy says take it.', narrativeSource: 'ai' })
    expect(m.claude).toHaveBeenCalledTimes(1)
  })

  it('aiLineupHelp off: start/sit advice is refused; on, it reads the request', async () => {
    const { POST } = await import('@/app/api/leagues/[leagueId]/ai/start-sit/route')
    const bad = () => new Request('http://localhost/api/leagues/L1/ai/start-sit', { method: 'POST', body: 'not json' }) as never

    leagueRow({ ...UNTOUCHED, settings: chose('aiLineupHelp') })
    const off = await POST(bad(), params)
    expect(off.status).toBe(403)
    expect(await off.json()).toMatchObject({ code: 'chimmy_helper_off', helper: 'lineup' })

    leagueRow(UNTOUCHED)
    expect((await POST(bad(), params)).status).toBe(400)
  })

  it('aiDraftRecs off: the Chimmy pick card is refused; on, it looks for the draft', async () => {
    const { GET } = await import('@/app/api/leagues/[leagueId]/draft/decision/route')
    const req = () => new Request('http://localhost/api/leagues/L1/draft/decision') as never

    leagueRow({ ...UNTOUCHED, settings: chose('aiDraftRecs') })
    const off = await GET(req(), params)
    expect(off.status).toBe(403)
    expect(await off.json()).toMatchObject({ code: 'chimmy_helper_off', helper: 'draft' })

    leagueRow(UNTOUCHED)
    const on = await GET(req(), params)
    expect(on.status).toBe(409)
    expect(await on.json()).toMatchObject({ reason: 'no_draft' })
  })

  it('aiChimmyEnabled off: the master switch refuses each helper, whatever its own switch says', async () => {
    const { POST } = await import('@/app/api/leagues/[leagueId]/ai/start-sit/route')
    leagueRow({ ...UNTOUCHED, aiChimmyEnabled: false, aiLineupHelp: true })
    const off = await POST(new Request('http://localhost/x', { method: 'POST', body: '{}' }) as never, params)
    expect(off.status).toBe(403)
    expect(await off.json()).toMatchObject({ code: 'chimmy_helper_off' })
  })
})

describe('where the gate is, and is not', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

  it('Chimmy chat grounded on a league checks the switches before it spends', () => {
    expect(read('app/api/chat/chimmy/route.ts')).toMatch(/chimmyHelperOffResponse\(\s*leagueSnapshot\.id,\s*chimmyHelperForChatTurn\(/)
    expect(read('app/api/ai/chimmy/route.ts')).toMatch(/chimmyHelperOffResponse\(leagueId, 'chimmy'\)/)
  })

  it('autopick and Chimmy-run teams never read these switches', () => {
    for (const rel of [
      'app/api/leagues/[leagueId]/draft/chimmy-manager-pick/route.ts',
      'app/api/leagues/[leagueId]/draft/ai-pick/route.ts',
      'app/api/leagues/[leagueId]/draft/autopick-expired/route.ts',
      'app/api/leagues/[leagueId]/trade/ai-decision/route.ts',
      'app/api/leagues/[leagueId]/trades/grade-preview/route.ts',
    ]) {
      expect(read(rel), rel).not.toMatch(/chimmyHelperSwitches/)
    }
  })

  it('the trade composer withholds Chimmy ideas and keeps the rosters', () => {
    const src = read('app/api/leagues/[leagueId]/trades/rosters/route.ts')
    expect(src).toMatch(/isChimmyHelperOnForLeague\(leagueId, 'trade'\)/)
    expect(src).toMatch(/suggestions: adviceOpen \? suggestions : \[\]/)
    expect(src).toMatch(/rosters: result,/)
  })
})
