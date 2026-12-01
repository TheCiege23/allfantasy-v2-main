/**
 * Taxi spots as startup draft rounds (owner, 2026-12-01: "make taxi an option", default off; and, asked the same day,
 * "last rounds taxi-eligible only"). lib/taxi/startupTaxiRounds.ts.
 */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  league: null as null | Record<string, unknown>,
  slots: [] as Array<Record<string, unknown>>,
}))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique: vi.fn(async () => m.league) } } }))
vi.mock('@/lib/league/league-draft-template-payload', () => ({
  getLeagueDraftTemplatePayload: vi.fn(async () => ({ template: { slots: m.slots }, formatType: 'dynasty' })),
}))

import {
  STARTUP_TAXI_ROUNDS_KEY,
  playerPoolForRound,
  readStartupTaxiRounds,
  startupTaxiExtraRounds,
  startupTaxiRoundsForDraft,
  taxiRoundEligible,
  taxiRoundsFor,
} from '@/lib/taxi/startupTaxiRounds'
import { computeStartupDraftCapacity, startupTaxiSlotCount } from '@/lib/draft/draftSettingsPolicy'
import { buildLineupSectionsFromPicks } from '@/lib/post-draft/buildStartersFromPicks'
import { getComputedDraftRounds } from '@/lib/draft/computedDraftRounds'

const ON = { [STARTUP_TAXI_ROUNDS_KEY]: true }

// NHL Dynasty Test's shape: 14 starters, 13 bench, 3 IR, 4 taxi → 27 startup rounds today.
const NHL_SLOTS = [
  { slotName: 'C', starterCount: 2, benchCount: 0, reserveCount: 0, taxiCount: 0, devyCount: 0 },
  { slotName: 'W', starterCount: 4, benchCount: 0, reserveCount: 0, taxiCount: 0, devyCount: 0 },
  { slotName: 'D', starterCount: 4, benchCount: 0, reserveCount: 0, taxiCount: 0, devyCount: 0 },
  { slotName: 'UTIL', starterCount: 2, benchCount: 0, reserveCount: 0, taxiCount: 0, devyCount: 0 },
  { slotName: 'G', starterCount: 2, benchCount: 0, reserveCount: 0, taxiCount: 0, devyCount: 0 },
  { slotName: 'BN', starterCount: 0, benchCount: 13, reserveCount: 0, taxiCount: 0, devyCount: 0 },
  { slotName: 'IR', starterCount: 0, benchCount: 0, reserveCount: 3, taxiCount: 0, devyCount: 0 },
  { slotName: 'TAXI', starterCount: 0, benchCount: 0, reserveCount: 0, taxiCount: 4, devyCount: 0 },
]

beforeEach(() => {
  m.league = { isDynasty: true, leagueVariant: null, leagueType: 'dynasty', settings: {} }
  m.slots = NHL_SLOTS
})

describe('which rounds are taxi rounds', () => {
  it('off by default; on, the last N rounds of a plain dynasty startup', () => {
    expect(readStartupTaxiRounds({})).toBe(false)
    expect(taxiRoundsFor(31, 4)).toEqual([28, 29, 30, 31])
    const base = { leagueType: 'dynasty', taxiSlots: 4, draftModeLabel: null, rounds: 31 }
    expect(startupTaxiRoundsForDraft({ ...base, settings: {} })).toEqual([])
    expect(startupTaxiRoundsForDraft({ ...base, settings: ON })).toEqual([28, 29, 30, 31])
  })

  it('never in a rookie draft, a split startup\'s drafts, a devy / C2C league, or with college rounds on', () => {
    const base = { settings: ON, leagueType: 'dynasty', taxiSlots: 4, rounds: 31 }
    expect(startupTaxiRoundsForDraft({ ...base, draftModeLabel: 'rookie' })).toEqual([])
    expect(startupTaxiRoundsForDraft({ ...base, draftModeLabel: 'startup_veteran' })).toEqual([])
    expect(startupTaxiRoundsForDraft({ ...base, draftModeLabel: null, leagueType: 'devy', isDynasty: true })).toEqual([])
    expect(startupTaxiRoundsForDraft({ ...base, draftModeLabel: null, collegeRoundsEnabled: true })).toEqual([])
    expect(startupTaxiExtraRounds({ settings: ON, leagueType: 'c2c', isDynasty: true, taxiSlots: 4 })).toBe(0)
    expect(startupTaxiExtraRounds({ settings: ON, leagueType: 'dynasty', taxiSlots: 4 })).toBe(4)
  })

  it('a taxi round is judged as rookies-only; every other round keeps the draft\'s pool', () => {
    expect(playerPoolForRound('all', 30, [28, 29, 30, 31])).toBe('rookies_only')
    expect(playerPoolForRound('all', 12, [28, 29, 30, 31])).toBe('all')
  })

  it('eligibility: a rookie, or unknown, passes; a non-rookie only where the league allows non-rookies within its limit', () => {
    const rookieOnly = { taxiAllowNonRookies: false, taxiYearsLimit: null }
    expect(taxiRoundEligible({ rookie: true, yearsExp: null, ...rookieOnly })).toBe(true)
    expect(taxiRoundEligible({ rookie: null, yearsExp: null, ...rookieOnly })).toBe(true)
    expect(taxiRoundEligible({ rookie: false, yearsExp: 1, ...rookieOnly })).toBe(false)
    const twoYears = { taxiAllowNonRookies: true, taxiYearsLimit: 2 }
    expect(taxiRoundEligible({ rookie: false, yearsExp: 2, ...twoYears })).toBe(true)
    expect(taxiRoundEligible({ rookie: false, yearsExp: 3, ...twoYears })).toBe(false)
    expect(taxiRoundEligible({ rookie: false, yearsExp: null, ...twoYears })).toBe(true)
  })
})

describe('the startup round count', () => {
  it('counts the template\'s taxi spots, once', () => {
    expect(computeStartupDraftCapacity(NHL_SLOTS as never)).toBe(27)
    expect(startupTaxiSlotCount(NHL_SLOTS as never)).toBe(4)
  })

  it('off: 27 rounds (starters + bench). On: 31 — the roster edit\'s recompute agrees with creation', async () => {
    expect((await getComputedDraftRounds('L'))?.rounds).toBe(27)
    m.league = { ...m.league!, settings: ON }
    expect((await getComputedDraftRounds('L'))?.rounds).toBe(31)
  })
})

describe('the finished draft puts taxi-round picks on the taxi squad', () => {
  it('a taxi pick takes no starter or bench spot', () => {
    const template = { slots: [{ slotName: 'C', starterCount: 1, benchCount: 0, reserveCount: 0, taxiCount: 0, devyCount: 0, allowedPositions: ['C'] }, { slotName: 'BN', starterCount: 0, benchCount: 1, reserveCount: 0, taxiCount: 0, devyCount: 0, allowedPositions: [] }] }
    const sections = buildLineupSectionsFromPicks(
      [
        { playerId: 'p1', playerName: 'Vet Center', position: 'C' },
        { playerId: 'p2', playerName: 'Bench Guy', position: 'C' },
        { playerId: 'p3', playerName: 'Rookie Center', position: 'C', taxi: true },
      ],
      template as never,
    )
    expect(sections.starters.map((p) => (p as { id?: string }).id)).toEqual(['p1'])
    expect(sections.bench.map((p) => (p as { id?: string }).id)).toEqual(['p2'])
    expect(sections.taxi.map((p) => (p as { id?: string }).id)).toEqual(['p3'])
  })
})

describe('every path that picks a player applies the taxi round', () => {
  it('pick check, autopick, the AI manager, finalization, the room snapshot and the room panel', () => {
    const checks: Array<[string, RegExp]> = [
      ['lib/live-draft-engine/PickSubmissionService.ts', /^\s*if \(taxiRounds\.includes\(roundForEligibility\) && pickSource !== 'keeper'/m],
      ['lib/live-draft-engine/PickSubmissionService.ts', /^\s*if \(!taxiRoundEligible\(\{ rookie, yearsExp,/m],
      ['lib/live-draft-engine/autopickBestAvailableSubmit.ts', /^\s*annualCombined \? 'all' : playerPoolForRound\(draftSession\.playerPool, current\.round, taxiRounds\),/m],
      ['lib/orphan-ai-manager/OrphanAIManagerService.ts', /^\s*const eligiblePool = await filterCandidatesForPlayerPool\(leagueId, roundPool,/m],
      ['lib/live-draft-engine/RosterAssignmentService.ts', /^\s*\.\.\.\(p\.taxiRound \? \{ taxi: true \} : \{\}\),/m],
      ['lib/live-draft-engine/DraftSessionService.ts', /^\s*\.\.\.\(taxiRounds \? \{ taxiRounds \} : \{\}\),/m],
      ['components/app/draft-room/DraftRoomPageClient.tsx', /^\s*taxiRounds=\{\(session as DraftSessionSnapshot \| null\)\?\.taxiRounds\}/m],
      ['lib/league-creation/canonical/executeCanonicalLeagueCreation.ts', /^\s*\? computeStartupDraftCapacity\(template\.template\?\.slots \?\? \[\]\) \+ startupTaxiRounds/m],
      ['lib/create-league-v2/submit.ts', /^\s*if \(lt === 'dynasty' && d\.startupTaxiRounds === true && d\.splitStartupDraft !== true/m],
      ['lib/taxi/taxiRulesService.ts', /^\s*merge\[STARTUP_TAXI_ROUNDS_KEY\] = body\.startupTaxiRounds/m],
    ]
    for (const [file, re] of checks) expect(readFileSync(file, 'utf8'), file).toMatch(re)
  })
})
