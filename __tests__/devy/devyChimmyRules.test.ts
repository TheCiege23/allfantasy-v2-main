/**
 * Chimmy states a Devy league's real rules in league chat (owner, 2026-12-26). `devy rules`, `taxi rules`, `draft format`
 * and `rookie transition` read only the old `DevyLeague` record, which no league made today has, so every answer said the
 * league was not set up. A league that still has the old record keeps the answers it had.
 *
 * The rows below are what creation writes (createCanonicalLeagueInTransaction.ts): `leagueType: 'devy'`, no variant.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({
  league: {} as Row,
  oldRecord: null as Row | null,
  devyConfig: null as Row | null,
  dynastyConfig: null as Row | null,
  draft: {} as Row,
  roster: null as Row | null,
  rights: [] as Row[],
  players: [] as Row[],
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    devyLeague: { findUnique: async () => db.oldRecord },
    league: { findUnique: async () => ({ ...db.league, dynastyConfig: db.dynastyConfig }) },
    devyLeagueConfig: { findUnique: async () => db.devyConfig },
    c2CLeagueConfig: { findUnique: async () => null },
    dynastyLeagueConfig: { findUnique: async () => db.dynastyConfig },
    roster: { findFirst: async () => db.roster },
    devyRights: { findMany: async () => db.rights },
    devyPlayer: { findMany: async () => db.players },
  },
}))
// What the draft stores say is lib/league-rules-explainer/loadDraftRules.ts's own test; its answer is given here.
vi.mock('@/lib/league-rules-explainer/loadDraftRules', () => ({ loadDraftRulesSafe: async () => db.draft }))
vi.mock('@/lib/roster-engine', () => ({ getRosterEngineRegistry: () => ({ isSupported: () => false }) }))
vi.mock('@/lib/scoring-defaults/LeagueScoringConfigResolver', () => ({ getLeagueScoringConfig: async () => null }))
vi.mock('@/lib/waiver-wire/settings-service', () => ({ getEffectiveLeagueWaiverSettings: async () => null }))
vi.mock('@/lib/league/viewerTeams', () => ({ viewingRosterWhere: async (leagueId: string, platformUserId: string) => ({ leagueId, platformUserId }) }))
vi.mock('@/lib/team-coowners/access', () => ({ acceptedCoOwnerRosterId: async () => null }))
vi.mock('@/lib/commissioner/permissions', () => ({ isCommissioner: async () => false }))
vi.mock('@/lib/devy/ai/devyChimmy', () => ({ evaluateDevyProspect: vi.fn(), generateImportSummary: vi.fn(), getDevyChimmyHelpText: () => 'help', getDevyRankings: vi.fn() }))

import { processDevyLeagueChatInput } from '@/lib/devy/devyChimmyLeagueChat'

async function ask(command: string): Promise<string[]> {
  const reply = await processDevyLeagueChatInput('l', 'u', `@chimmy ${command}`)
  if (reply?.outcome !== 'post_user_and_chimmy') throw new Error(`no public reply to "${command}"`)
  return reply.chimmyMessages[0].text.split('\n')
}

const NFL = { devySlotCount: 6, taxiSlots: 4, proRounds: 21, rookieRounds: 4 }
const NBA = { devySlotCount: 5, taxiSlots: 3, proRounds: 13, rookieRounds: 2 }

/** A league as the create form makes it today. */
function newLeague(sport: 'NFL' | 'NBA', size: typeof NFL) {
  db.oldRecord = null
  db.league = {
    id: 'l', platform: 'manual', sport, leagueType: 'devy', leagueVariant: null, isDynasty: true, bestBallMode: false, taxiSlots: 0,
    settings: { startupCollegeDraft: { mode: 'separate', format: 'devy', status: 'pending', collegeRounds: size.devySlotCount } },
  }
  db.devyConfig = {
    id: 'c', leagueId: 'l', devySlotCount: size.devySlotCount, taxiSize: size.taxiSlots, rookieDraftRounds: size.rookieRounds, devyDraftRounds: 4,
    devyPickTradeRules: 'allowed', promotionTiming: 'manager_choice_before_rookie_draft', maxYearlyDevyPromotions: null, rightsExpirationEnabled: false,
  }
  db.dynastyConfig = { taxiSlots: size.taxiSlots, taxiEligibilityYears: 1, taxiDeadlineWeek: null, rookiePickOrderMethod: 'max_pf', rookieDraftRounds: size.rookieRounds, rookieDraftType: 'linear' }
  db.draft = { draftType: 'snake', draftRounds: size.proRounds, draftDevyRounds: [], draftStatus: 'scheduled' }
}

beforeEach(() => {
  db.roster = { id: 'r1' }
  db.rights = []
  db.players = []
})

describe.each([
  ['NFL' as const, NFL],
  ['NBA' as const, NBA],
])('an %s devy league made today', (sport, size) => {
  beforeEach(() => newLeague(sport, size))

  it('devy rules', async () => {
    expect(await ask('devy rules')).toEqual([
      '📘 Devy rules',
      `• Each team has ${size.devySlotCount} devy spots for college players. They don't count against the pro roster.`,
      `• After the ${sport} draft, you choose whether to promote a prospect who turned pro. Decide before the rookie draft.`,
      '• Devy picks can be traded.',
    ])
  })

  it('taxi rules', async () => {
    expect(await ask('taxi rules')).toEqual([
      '🚕 Taxi rules',
      `• The taxi squad holds up to ${size.taxiSlots} young players without using a roster spot. Taxi players cannot start.`,
      '• Only rookies can go on the taxi squad.',
      '• A player can spend up to 2 seasons on the taxi squad.',
    ])
  })

  it('draft format: the pro draft, the college draft after it, then the rookie draft', async () => {
    const lines = await ask('draft format')
    expect(lines[0]).toBe('📋 Draft format')
    expect(lines[1]).toMatch(new RegExp(`^• The draft is a snake draft with ${size.proRounds} rounds`))
    expect(lines[2]).toMatch(/every round is for pro players only/)
    expect(lines[3]).toBe(`• College players have their own draft after it, with ${size.devySlotCount} rounds.`)
    expect(lines.slice(4).join('\n')).toContain(`• The rookie draft has ${size.rookieRounds} rounds, in the same order every round.`)
    expect(lines.at(-1)).toBe('• Every year after the first, the rookie draft is followed by a devy draft with 4 rounds of college players.')
  })

  it('no answer says the league is not set up, or shows a raw setting name', async () => {
    for (const command of ['devy rules', 'taxi rules', 'draft format', 'rookie transition']) {
      expect((await ask(command)).join('\n'), command).not.toMatch(/configur|DevyLeague|leagueRules\.|_|\{\{/)
    }
  })
})

describe('the commissioner changes the settings', () => {
  beforeEach(() => newLeague('NFL', NFL))

  it('devy rules follow', async () => {
    Object.assign(db.devyConfig!, { devySlotCount: 1, promotionTiming: 'immediate_after_pro_draft', maxYearlyDevyPromotions: 2, rightsExpirationEnabled: true, devyPickTradeRules: 'no_trade' })
    expect((await ask('devy rules')).slice(1)).toEqual([
      "• Each team has 1 devy spot for college players. They don't count against the pro roster.",
      '• After the NFL draft, a prospect who turned pro joins your pro roster automatically if you have an open spot.',
      '• Each team can promote 2 players a year.',
      '• You can lose the rights to a prospect you leave unpromoted for more than a season after turning pro.',
      "• Devy picks can't be traded.",
    ])
  })

  it('taxi rules follow, in a best ball league too', async () => {
    db.league.bestBallMode = true
    Object.assign(db.dynastyConfig!, { taxiSlots: 7, taxiEligibilityYears: 3, taxiDeadlineWeek: 9 })
    const lines = await ask('taxi rules')
    expect(lines[1]).toContain('up to 7 young players')
    expect(lines).toContain('• Players in their first 3 seasons can go on the taxi squad.')
    expect(lines).toContain('• Moves onto the taxi squad close after week 9.')
  })

  it('one merged draft has no college draft after it', async () => {
    db.league.settings = { startupCollegeDraft: { mode: 'merged', format: 'devy', status: 'open', collegeRounds: 6 } }
    db.draft = { draftType: 'snake', draftRounds: 27, draftDevyRounds: [22, 23, 24, 25, 26, 27], draftStatus: 'scheduled' }
    const text = (await ask('draft format')).join('\n')
    expect(text).toContain('Rounds 22–27 are devy rounds')
    expect(text).not.toContain('their own draft')
  })

  it('the yearly devy draft follows its own rounds, and is not promised when they are 0', async () => {
    db.devyConfig!.devyDraftRounds = 1
    expect((await ask('draft format')).at(-1)).toContain('a devy draft with 1 round of college players')
    db.devyConfig!.devyDraftRounds = 0
    expect((await ask('draft format')).join('\n')).not.toContain('devy draft')
  })

  it('a college draft that is already open is not promised again', async () => {
    db.league.settings = { startupCollegeDraft: { mode: 'separate', format: 'devy', status: 'open', collegeRounds: 6 } }
    expect((await ask('draft format')).join('\n')).not.toContain('their own draft')
  })
})

describe('rookie transition', () => {
  beforeEach(() => newLeague('NBA', NBA))

  it('lists the asker\'s prospects who are leaving school, and nobody else', async () => {
    const player = (id: string, name: string, draftStatus: string) => ({ id, name, position: 'PG', school: 'Alpha State', draftStatus })
    db.players = [player('a', 'Ready Player', 'drafted'), player('b', 'Held Player', 'drafted'), player('c', 'Student Player', 'college')]
    db.rights = [
      { id: '1', devyPlayerId: 'a', state: 'PROMOTION_ELIGIBLE' },
      { id: '2', devyPlayerId: 'b', state: 'DRAFTED_RIGHTS_HELD' },
      { id: '3', devyPlayerId: 'c', state: 'NCAA_DEVY_ACTIVE' },
    ]
    const lines = await ask('rookie transition')
    expect(lines[0]).toBe('🔁 Your prospects turning pro')
    expect(lines.slice(1).sort()).toEqual(['• Held Player (PG, Alpha State): Drafted', '• Ready Player (PG, Alpha State): Ready to promote'])
  })

  it('says so when nobody is, and tells only the asker when they have no team', async () => {
    expect(await ask('rookie transition')).toEqual(['🔁 None of your prospects are turning pro right now.'])
    db.roster = null
    expect(await processDevyLeagueChatInput('l', 'u', '@chimmy rookie transition')).toEqual({ outcome: 'suppress_public', privateNotice: 'You need a team in this league first.' })
  })
})

describe.each(['NFL' as const, 'NBA' as const])('an %s league with the old record keeps its answers', (sport) => {
  it('devy, taxi and draft', async () => {
    newLeague(sport, sport === 'NBA' ? NBA : NFL)
    db.oldRecord = { id: 'old', devySlots: 9, maxDevyPerTeam: 9, devyGradBehavior: 'move_to_taxi', taxiSlots: 8, taxiMaxExperienceYears: 2, startupDraftFormat: 'snake', futureDraftFormat: 'linear' }
    expect((await ask('devy rules')).join('\n')).toContain('Devy slots per team: **9**')
    expect((await ask('taxi rules')).join('\n')).toContain('Slots: **8**')
    expect(await ask('draft format')).toEqual(['📋 Draft format', '• Startup: **snake**', '• Future rookie/devy: **linear**'])
  })
})

it('an imported league is never given our default settings as its rules', async () => {
  newLeague('NFL', NFL)
  db.league.platform = 'sleeper'
  for (const command of ['devy rules', 'taxi rules', 'draft format']) {
    expect((await ask(command)).slice(1)).toEqual(["This league's rules are set on the platform it came from."])
  }
})
