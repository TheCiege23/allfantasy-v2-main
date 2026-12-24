// @vitest-environment node
/**
 * Creating a King of the Hill league: the create screens and the server agree, in every sport.
 *
 * King of the Hill is a crown on a Redraft or a Keeper league (lib/king-of-the-hill/). This file proves the
 * request side with no database: what the wizard offers is what `POST /api/leagues` accepts, what the
 * wizard cannot build the server refuses, and an odd-size league is gated exactly as its base is.
 * `koth-create-db.test.ts` proves the league that request writes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ hasPlan: false, executeMock: vi.fn() }))

vi.mock('@/lib/prisma', () => ({ prisma: { userProfile: { findFirst: vi.fn() }, league: { findFirst: vi.fn() } } }))
vi.mock('@/lib/entitlements/afCommissionerPlan', () => ({
  hasAfCommissionerPlan: vi.fn(async () => h.hasPlan),
  AF_COMMISSIONER_PLAN_FEATURE: 'commissioner_ai_tools',
}))
vi.mock('@/lib/league-creation/canonical/executeCanonicalLeagueCreation', () => ({
  executeCanonicalLeagueCreation: h.executeMock,
}))
vi.mock('@/lib/redraft-creation/resolve-app-user-for-league', () => ({
  resolveAppUserIdForLeagueCreate: vi.fn(async () => ({ ok: true, appUserId: 'app-user-1', resolvedVia: 'id' as const })),
}))
vi.mock('@/lib/meta-capi', () => ({ trackMetaServerEvent: vi.fn(async () => undefined) }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'app-user-1' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))

import { postCreateLeague } from '@/lib/league-creation/canonical/createLeagueHandler'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'
import { normalizeConceptToFormat } from '@/lib/league-creation/canonical/normalizeConcept'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 as CATALOG } from '@/lib/league-creation/options-catalog-seed-data'
import { FORMAT_LINKS } from '@/lib/create-league-v2/format-links'
import { analyzeCreateLeagueCompletion } from '@/lib/create-league-v2/form-completion'
import { applyRequestedFormat, parseRequestedFormat } from '@/lib/create-league-v2/requestedFormat'
import { getDraftTypeOptions, getScoringPresetOptionsForSelection, getTeamCountOptions } from '@/lib/create-league-v2/rules-engine'
import {
  DEFAULT_V2_STATE,
  isKingOfTheHillSelected,
  kingOfTheHillRulesFor,
  kothTeamCountOptions,
  type CreateLeagueV2State,
  type SupportedSport,
} from '@/lib/create-league-v2/state'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import {
  nextStateForIdp,
  nextStateForKingOfTheHill,
  nextStateForLeagueType,
  nextStateForSport,
} from '@/components/create-league-v2/CreateLeagueWizard'
import {
  KOTH_CREATE_SPORTS,
  KOTH_PUBLIC_BONUS_LINE,
  KOTH_SCORING_PRESETS,
  KOTH_TEAM_COUNTS,
  checkKothCreateSetup,
  kothBonusHint,
  kothStartingBonus,
} from '@/lib/king-of-the-hill/creation'
import { KOTH_DEFAULT_RULES, isKothCrownBonus, kingOfTheHillRuleLines, readKingOfTheHillRules, type KothBaseFormat } from '@/lib/king-of-the-hill/rules'

const SPORTS: readonly SupportedSport[] = ['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB', 'SOCCER']
const BASES: readonly KothBaseFormat[] = ['redraft', 'keeper']
/** Written out rather than read from the code: changing what a new league starts on should be a decision. */
const STARTING_BONUS: Record<SupportedSport, number> = { NFL: 10, NCAAF: 10, NBA: 60, NCAAB: 35, MLB: 20, NHL: 15, SOCCER: 6 }
const PAIRS = SPORTS.flatMap((sport) => BASES.map((base) => [sport, base] as const))

/** The wizard on a King of the Hill league: the sport picked, then the King of the Hill tile, then the base. */
function wizardState(sport: SupportedSport, base: KothBaseFormat, patch: Partial<CreateLeagueV2State> = {}): CreateLeagueV2State {
  let state: CreateLeagueV2State = { ...DEFAULT_V2_STATE, ...nextStateForSport(DEFAULT_V2_STATE, sport) }
  state = { ...state, ...nextStateForKingOfTheHill(state), leagueTypeTouched: true }
  if (base !== 'redraft') state = { ...state, ...nextStateForKingOfTheHill(state, base) }
  return { ...state, name: `KOTH ${sport} ${base}`, nameTouched: true, draftScheduleLater: true, ...patch }
}

/** The request the wizard's own submit sends for a state, captured instead of posted. */
async function requestFor(state: CreateLeagueV2State): Promise<Record<string, unknown>> {
  let sent: Record<string, unknown> | null = null
  vi.stubGlobal('fetch', async (_input: unknown, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body ?? '{}'))
    return new Response(JSON.stringify({ success: true, league: { id: 'league-1' }, homepageUrl: '/league/league-1' }), { status: 200 })
  })
  try {
    await submitCreateLeagueV2(state)
  } finally {
    vi.unstubAllGlobals()
  }
  if (!sent) throw new Error('the wizard sent nothing')
  return sent
}

function post(payload: Record<string, unknown>) {
  return postCreateLeague(new Request('http://localhost/api/leagues', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  h.hasPlan = false
  h.executeMock.mockResolvedValue({
    ok: true,
    response: { success: true, league: { id: 'league-new', concept: 'redraft', sport: 'NFL' }, homepageUrl: '/league/league-new' },
  })
})

describe('King of the Hill is on the create menu', () => {
  it('is a format the server creates, in all seven sports, and no longer a "Coming soon" link', () => {
    expect(CATALOG.concepts.some((concept) => concept.id === 'king_of_the_hill')).toBe(true)
    expect([...(CATALOG.allowedSportsByConcept.king_of_the_hill ?? [])].sort()).toEqual([...SPORTS].sort())
    expect([...KOTH_CREATE_SPORTS].sort()).toEqual([...SPORTS].sort())
    expect(FORMAT_LINKS.map((link) => link.id)).not.toContain('king_of_the_hill')
    expect(FORMAT_LINKS.some((link) => link.comingSoon)).toBe(false)
  })

  it('is stored as the Redraft or Keeper league it is built on, tagged King of the Hill', () => {
    expect(normalizeConceptToFormat('king_of_the_hill')).toEqual({ formatId: 'redraft', aliasTags: ['king_of_the_hill'] })
    expect(normalizeConceptToFormat('king_of_the_hill', { kingOfTheHill: { baseFormat: 'keeper' } }))
      .toEqual({ formatId: 'keeper', aliasTags: ['king_of_the_hill'] })
    // Anything that is not Redraft or Keeper is refused at validation, never built as something else.
    expect(normalizeConceptToFormat('king_of_the_hill', { kingOfTheHill: { baseFormat: 'dynasty' } })?.formatId).toBe('redraft')
    expect(checkKothCreateSetup({ kingOfTheHill: { baseFormat: 'dynasty' } })?.path).toBe('conceptSetup.kingOfTheHill.baseFormat')
  })

  it('opens from a link that asks for it', () => {
    expect(parseRequestedFormat('king_of_the_hill')).toBe('king_of_the_hill')
    const state = applyRequestedFormat({ ...DEFAULT_V2_STATE, ...nextStateForSport(DEFAULT_V2_STATE, 'NHL') }, 'king_of_the_hill')
    expect(isKingOfTheHillSelected(state)).toBe(true)
    expect(state.sport).toBe('NHL')
  })
})

describe.each(PAIRS)('the wizard on King of the Hill: %s on a %s base', (sport, base) => {
  it('starts on the default rules with nothing left to fix', () => {
    const state = wizardState(sport, base)
    expect(state.leagueType).toBe(base)
    expect(kingOfTheHillRulesFor(state)).toEqual({ ...KOTH_DEFAULT_RULES, baseFormat: base, crownBonus: STARTING_BONUS[sport] })
    expect(analyzeCreateLeagueCompletion(state)).toEqual([])
  })

  it('offers only points scoring, and the server takes every preset offered', async () => {
    const state = wizardState(sport, base)
    const offered = getScoringPresetOptionsForSelection({ leagueType: base, sport, idpSelected: false, kothSelected: true }).map((o) => o.id)
    expect(offered.length).toBeGreaterThan(0)
    expect(offered.every((id) => KOTH_SCORING_PRESETS[sport].includes(id))).toBe(true)
    expect(offered).toContain(state.scoringPresetId)
    for (const scoringPresetId of offered) {
      const request = await requestFor({ ...state, scoringPresetId })
      expect(validateCreatePayload(request), `${scoringPresetId}`).toMatchObject({ ok: true })
    }
  })

  it('offers 4 to 20 teams, and the server takes every size offered', async () => {
    const state = wizardState(sport, base)
    const sizes = kothTeamCountOptions(getTeamCountOptions(sport, base, state.soccerPipeline))
    expect(sizes).toContain(12)
    expect(sizes.every((n) => KOTH_TEAM_COUNTS.includes(n))).toBe(true)
    // Odd sizes are there too: an odd King of the Hill league is a real league (median or an extra matchup).
    expect(sizes.some((n) => n % 2 === 1)).toBe(sport !== 'NCAAF' && sport !== 'NCAAB' && sport !== 'SOCCER' ? true : base === 'redraft')
    for (const teamCount of sizes) {
      const sized = { ...state, teamCount }
      expect(analyzeCreateLeagueCompletion(sized).map((i) => i.code), `${teamCount} teams`).toEqual([])
      expect(validateCreatePayload(await requestFor(sized)), `${teamCount} teams`).toMatchObject({ ok: true })
    }
  })

  it('offers its base’s draft types, and the server takes each one', async () => {
    const state = wizardState(sport, base)
    const draftTypes = getDraftTypeOptions(base, sport).map((option) => option.id)
    expect(draftTypes).toContain('snake')
    for (const draftType of draftTypes) {
      const request = await requestFor({ ...state, draftType: draftType as CreateLeagueV2State['draftType'] })
      expect(validateCreatePayload(request), draftType).toMatchObject({ ok: true })
    }
  })

  it('sends the crown rules the commissioner chose', async () => {
    const chosen = { crownMode: 'top_score', crownBonus: 7.5, dropCount: 2, playoffDrops: true, playoffBonus: false } as const
    const request = await requestFor(wizardState(sport, base, { kingOfTheHill: chosen }))
    expect(request.concept).toBe('king_of_the_hill')
    expect((request.conceptSetup as Record<string, unknown>).kingOfTheHill).toEqual({ baseFormat: base, ...chosen, bestBall: false })
    const validated = validateCreatePayload(request)
    expect(validated).toMatchObject({ ok: true })
  })

  it('sends best ball lineups when they are chosen, as the same King of the Hill league', async () => {
    const plain = await requestFor(wizardState(sport, base))
    const state = wizardState(sport, base)
    const request = await requestFor({ ...state, kingOfTheHill: { ...state.kingOfTheHill!, bestBall: true } })
    // One rule differs. Not a Best Ball league: same concept, scoring, draft and size.
    expect((request.conceptSetup as { kingOfTheHill: object }).kingOfTheHill).toEqual({ ...(plain.conceptSetup as { kingOfTheHill: object }).kingOfTheHill, bestBall: true })
    const rest = ({ conceptSetup: _setup, ...body }: Record<string, unknown>) => body
    expect(rest(request)).toEqual(rest(plain))
    expect(validateCreatePayload(request)).toMatchObject({ ok: true })
  })
})

describe('what the King of the Hill wizard cannot build, the server refuses', () => {
  const body = (patch: Record<string, unknown> = {}, rules: Record<string, unknown> = {}) => ({
    concept: 'king_of_the_hill', sport: 'NFL', scoringPreset: 'fb_half_ppr', teamCount: 12, draftType: 'snake',
    leagueName: 'King Test', conceptSetup: { kingOfTheHill: { baseFormat: 'redraft', ...rules } }, ...patch,
  })

  it('accepts the plain request, so each refusal below is about the one thing it changes', () => {
    expect(validateCreatePayload(body())).toMatchObject({ ok: true })
  })

  it.each([
    ['a base that is not Redraft or Keeper', { baseFormat: 'dynasty' }, 'conceptSetup.kingOfTheHill.baseFormat'],
    ['a crown rule that does not exist', { crownMode: 'coin_flip' }, 'conceptSetup.kingOfTheHill.crownMode'],
    ['a bonus over 100', { crownBonus: 101 }, 'conceptSetup.kingOfTheHill.crownBonus'],
    ['a negative bonus', { crownBonus: -1 }, 'conceptSetup.kingOfTheHill.crownBonus'],
    ['more than three players lost', { dropCount: 4 }, 'conceptSetup.kingOfTheHill.dropCount'],
    ['a playoff switch that is not on or off', { playoffDrops: 'yes' }, 'conceptSetup.kingOfTheHill.playoffDrops'],
    ['best ball lineups that are not on or off', { bestBall: 'yes' }, 'conceptSetup.kingOfTheHill.bestBall'],
  ])('%s', (_label, rules, path) => {
    const result = validateCreatePayload(body({}, rules))
    expect(result.ok).toBe(false)
    expect(result).toMatchObject({ status: 400, errors: [{ path }] })
  })

  it.each([2, 3, 21, 22, 24])('%i teams', (teamCount) => {
    expect(validateCreatePayload(body({ teamCount })).ok).toBe(false)
  })

  it.each([
    ['NBA', 'nba_9cat'], ['NBA', 'nba_8cat'], ['MLB', 'mlb_5x5'], ['NHL', 'nhl_categories'],
  ])('category scoring: %s %s', (sport, scoringPreset) => {
    const result = validateCreatePayload(body({ sport, scoringPreset }))
    expect(result.ok).toBe(false)
  })

  it('a slow draft on a Redraft base, which Redraft itself refuses', () => {
    expect(validateCreatePayload(body({ draftType: 'slow_draft' })).ok).toBe(false)
    expect(validateCreatePayload(body({ draftType: 'slow_draft' }, { baseFormat: 'keeper' }))).toMatchObject({ ok: true })
  })

  it('IDP together with the crown', () => {
    const idp = wizardState('NFL', 'redraft')
    const asIdp = { ...idp, ...nextStateForIdp(idp) }
    expect(isKingOfTheHillSelected(asIdp)).toBe(false)
  })
})

describe('moving around the wizard', () => {
  it('leaves King of the Hill when another format tile is picked', () => {
    const state = wizardState('NFL', 'redraft')
    for (const tile of ['redraft', 'keeper', 'dynasty', 'guillotine'] as const) {
      const next = { ...state, ...nextStateForLeagueType(state, tile) }
      expect(isKingOfTheHillSelected(next), tile).toBe(false)
      expect(next.leagueType).toBe(tile)
    }
  })

  it('keeps the crown and the chosen rules when the sport or the base changes', () => {
    const chosen = { crownMode: 'top_score', crownBonus: 15, dropCount: 1, playoffDrops: true, playoffBonus: true, bestBall: true } as const
    let state = wizardState('NFL', 'redraft', { kingOfTheHill: chosen })
    state = { ...state, ...nextStateForKingOfTheHill(state, 'keeper') }
    expect(state.leagueType).toBe('keeper')
    expect(kingOfTheHillRulesFor(state)).toEqual({ baseFormat: 'keeper', ...chosen })
    for (const sport of SPORTS) {
      const moved = { ...state, ...nextStateForSport(state, sport) }
      expect(kingOfTheHillRulesFor(moved), sport).toEqual({ baseFormat: 'keeper', ...chosen })
      expect(analyzeCreateLeagueCompletion({ ...moved, name: 'Crown', nameTouched: true }).map((i) => i.code), sport).toEqual([])
    }
  })

  it('moves a bonus nobody touched to the new sport’s number, there and back', () => {
    for (const from of SPORTS) {
      for (const to of SPORTS) {
        const state = wizardState(from, 'redraft')
        const moved = { ...state, ...nextStateForSport(state, to) }
        expect(kingOfTheHillRulesFor(moved)?.crownBonus, `${from} to ${to}`).toBe(STARTING_BONUS[to])
        expect(kingOfTheHillRulesFor({ ...moved, ...nextStateForSport(moved, from) })?.crownBonus, `${to} back to ${from}`).toBe(STARTING_BONUS[from])
      }
    }
  })

  it('names a rule the server would refuse before the request is sent', () => {
    const state = wizardState('NFL', 'redraft', { kingOfTheHill: { ...KOTH_DEFAULT_RULES, crownBonus: 180 } })
    // The rules are normalized on the way out, so a stored 180 can never reach the server as 180.
    expect(kingOfTheHillRulesFor(state)?.crownBonus).toBe(100)
    const tooFew = { ...state, teamCount: 2 }
    expect(analyzeCreateLeagueCompletion(tooFew).map((i) => i.code)).toContain('team_count_invalid')
  })
})

describe('the King’s starting bonus is sized to the sport', () => {
  it.each(SPORTS)('%s', (sport) => {
    expect(kothStartingBonus(sport)).toBe(STARTING_BONUS[sport])
    expect(isKothCrownBonus(kothStartingBonus(sport))).toBe(true)
    expect(kothBonusHint(sport)).toContain(`+${STARTING_BONUS[sport]}.`)
    expect(kothBonusHint(sport, 'es')).toContain(`+${STARTING_BONUS[sport]}.`)
    expect(kothBonusHint(sport, 'es')).not.toBe(kothBonusHint(sport))
  })

  it('🛑 leaves every existing league alone: a stored bonus is read as stored, and none stored is still +10', () => {
    for (const sport of SPORTS) {
      expect(readKingOfTheHillRules({ sport, conceptSetup: { kingOfTheHill: { baseFormat: 'redraft', crownBonus: 10 } } }).crownBonus, sport).toBe(10)
      expect(readKingOfTheHillRules({ sport, conceptSetup: { kingOfTheHill: { baseFormat: 'redraft' } } }).crownBonus, sport).toBe(10)
    }
    expect(readKingOfTheHillRules({ conceptSetup: { kingOfTheHill: { baseFormat: 'redraft', crownBonus: 50 } } }).crownBonus).toBe(50)
  })

  it('names the range in the public line from the same numbers', () => {
    expect(KOTH_PUBLIC_BONUS_LINE).toContain('+6 in soccer')
    expect(KOTH_PUBLIC_BONUS_LINE).toContain('+10 in football')
    expect(KOTH_PUBLIC_BONUS_LINE).toContain('+60 in the NBA')
  })
})

describe('the season, in plain words, before the league is created', () => {
  it('describes the default season from Week 1 to the champion', () => {
    const text = kingOfTheHillRuleLines({ ...KOTH_DEFAULT_RULES }).join(' ')
    expect(text).toMatch(/Week 1/)
    expect(text).toMatch(/\+10/)
    expect(text).toMatch(/FAAB/)
    expect(text).toMatch(/one (player )?(from each|per) position/i)
    expect(text).toMatch(/playoff/i)
    expect(text).toMatch(/champion/i)
  })

  it('rewrites itself as the rules change', () => {
    const matchup = kingOfTheHillRuleLines({ ...KOTH_DEFAULT_RULES }).join(' ')
    const topScore = kingOfTheHillRuleLines({ ...KOTH_DEFAULT_RULES, crownMode: 'top_score', crownBonus: 5, dropCount: 0, playoffDrops: true }).join(' ')
    expect(topScore).not.toBe(matchup)
    expect(topScore).toMatch(/\+5/)
    expect(topScore).not.toMatch(/\+10/)
    const keeper = kingOfTheHillRuleLines({ ...KOTH_DEFAULT_RULES, baseFormat: 'keeper' }).join(' ')
    expect(keeper).toMatch(/keep/i)
  })
})

describe('an odd-size King of the Hill league is gated as its base league is', () => {
  const payload = (base: KothBaseFormat, teamCount: number) => ({
    concept: 'king_of_the_hill', sport: 'NFL', scoringPreset: 'fb_half_ppr', teamCount, draftType: 'snake',
    leagueName: 'Odd Crown', conceptSetup: { kingOfTheHill: { baseFormat: base } },
  })

  it.each(BASES)('%s: 13 teams needs AF Commissioner, 12 does not', async (base) => {
    const refused = await post(payload(base, 13))
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ errors: [{ path: 'teamCount', code: 'ODD_TEAM_COUNT_REQUIRES_AF_COMMISSIONER' }] })
    expect(h.executeMock).not.toHaveBeenCalled()

    const even = await post(payload(base, 12))
    expect(even.status, JSON.stringify(await even.clone().json())).toBe(200)
    expect(h.executeMock).toHaveBeenCalledTimes(1)
    expect(h.executeMock.mock.calls[0]![0].body).toMatchObject({
      concept: 'king_of_the_hill', teamCount: 12, conceptSetup: { kingOfTheHill: { baseFormat: base } },
    })
  })

  it.each(BASES)('%s: 13 teams is created with AF Commissioner', async (base) => {
    h.hasPlan = true
    const created = await post(payload(base, 13))
    expect(created.status, JSON.stringify(await created.clone().json())).toBe(200)
    expect(h.executeMock.mock.calls[0]![0].body).toMatchObject({ concept: 'king_of_the_hill', teamCount: 13 })
  })
})
