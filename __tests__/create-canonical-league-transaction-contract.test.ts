import { describe, expect, it, vi } from 'vitest'
import { createCanonicalLeagueInTransaction } from '@/lib/league-creation/canonical/createCanonicalLeagueInTransaction'

function buildTx() {
  let rosterCreateCount = 0
  let teamCreateCount = 0
  const tx = {
    userProfile: {
      findUnique: vi.fn().mockResolvedValue({ displayName: 'Creator Name', xpLevel: 9, legacyCareerLevel: null }),
    },
    appUser: {
      findUnique: vi.fn().mockResolvedValue({ username: 'creator_user', email: 'creator@test.local' }),
    },
    league: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'league-1' }),
      update: vi.fn().mockResolvedValue({ id: 'league-1' }),
    },
    leagueSettings: {
      create: vi.fn().mockResolvedValue({ id: 'ls-1' }),
    },
    leagueWaiverSettings: {
      create: vi.fn().mockResolvedValue({ id: 'lws-1' }),
    },
    scoringSettingsSnapshot: {
      create: vi.fn().mockResolvedValue({ id: 'score-1' }),
    },
    guillotineLeagueConfig: {
      upsert: vi.fn().mockResolvedValue({ id: 'g-1' }),
    },
    idpLeagueConfig: {
      upsert: vi.fn().mockResolvedValue({ id: 'idp-1' }),
    },
    dynastyLeagueConfig: {
      upsert: vi.fn().mockResolvedValue({ id: 'dynasty-1' }),
    },
    devyLeagueConfig: {
      upsert: vi.fn().mockResolvedValue({ id: 'devy-1' }),
    },
    c2CLeagueConfig: {
      upsert: vi.fn().mockResolvedValue({ id: 'c2c-1' }),
    },
    redraftLeagueExtendedSettings: {
      create: vi.fn().mockResolvedValue({ id: 'ext-1' }),
    },
    redraftLeagueDraftProfile: {
      create: vi.fn().mockResolvedValue({ id: 'dp-1' }),
    },
    redraftLeagueHomepageState: {
      create: vi.fn().mockResolvedValue({ id: 'home-1' }),
    },
    redraftLeagueSportIntegration: {
      create: vi.fn().mockResolvedValue({ id: 'si-1' }),
    },
    redraftLeagueChatRoom: {
      create: vi.fn().mockResolvedValue({ id: 'chat-1' }),
    },
    roster: {
      create: vi.fn().mockImplementation(async (args?: any) => {
        rosterCreateCount += 1
        return {
          id: `roster-${rosterCreateCount}`,
          platformUserId: args?.data?.platformUserId ?? `platform-${rosterCreateCount}`,
        }
      }),
    },
    leagueTeam: {
      create: vi.fn().mockImplementation(async () => {
        teamCreateCount += 1
        return { id: `team-${teamCreateCount}` }
      }),
    },
    redraftLeagueMember: {
      create: vi.fn().mockResolvedValue({ id: 'member-1' }),
    },
    leagueEntrySlot: {
      createMany: vi.fn().mockResolvedValue({ count: 12 }),
    },
    draftSession: {
      create: vi.fn().mockResolvedValue({ id: 'ds-1' }),
    },
    leagueInvite: {
      create: vi.fn().mockResolvedValue({ id: 'invite-1', token: 'JOIN12345' }),
    },
    findLeagueListing: {
      upsert: vi.fn().mockResolvedValue({ id: 'listing-1' }),
    },
  }

  return tx
}

function buildBody(overrides: Record<string, unknown> = {}) {
  return {
    concept: 'redraft',
    sport: 'NFL',
    teamCount: 12,
    draftType: 'snake',
    scoringPreset: 'fb_half_ppr',
    leagueName: 'Contract League',
    language: 'en',
    tradeReviewMode: 'commissioner',
    ...overrides,
  } as any
}

function buildEngine(overrides: Record<string, unknown> = {}) {
  const { formatResolution: formatResolutionOverrides, ...topLevelOverrides } = overrides as any
  return {
    presetKey: 'preset-contract',
    leagueFormatId: 'redraft',
    settingsSnapshot: {},
    formatResolution: {
      draftDefaults: {
        rounds_default: 15,
        timer_seconds_default: 90,
      },
      waiverDefaults: {
        waiver_type: 'faab',
        processing_days: [2],
        processing_time_utc: '12:00:00',
        max_claims_per_period: 3,
        FAAB_budget_default: 100,
        claim_priority_behavior: 'reverse_standings',
        game_lock_behavior: 'game_time',
        free_agent_unlock_behavior: 'instant',
      },
      modifiers: [],
      ...formatResolutionOverrides,
    },
    ...topLevelOverrides,
  } as any
}

describe('createCanonicalLeagueInTransaction contract', () => {
  it('writes canonical records and defaults for create->finder/join/draft-intro flow', async () => {
    const tx = buildTx()

    const body = buildBody()
    const engine = buildEngine()

    const result = await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', body, engine)

    expect(result.leagueId).toBe('league-1')
    expect(result.inviteUrl).toBe('/join/JOIN12345')

    const homepage = new URL(result.homepageUrl, 'http://localhost')
    expect(homepage.pathname).toBe('/league/league-1')
    expect(homepage.searchParams.get('created')).toBe('1')
    expect(homepage.searchParams.get('showInvite')).toBe('1')
    // Chat no longer opens over a league you just made (owner, 2026-11-25).
    expect(homepage.searchParams.get('openChat')).toBeNull()
    expect(homepage.searchParams.get('playIntro')).toBe('1')

    expect(tx.league.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'app-user-1',
          isCommissioner: true,
          name: 'Contract League',
          timezone: 'America/New_York',
          language: 'en',
          leagueType: 'redraft',
          leagueSize: 12,
          // 'half_ppr', not 'PPR': the fixture below uses scoringPreset 'fb_half_ppr'.
          // scoringFormatForPreset (lib/league-concepts/redraftDefaults.ts) and
          // scoring-presets.ts's build() -- the wizard-facing preset resolver -- independently
          // agree on 'half_ppr' for this exact preset id. This assertion asserted 'PPR' for two
          // months (since 2026-06-12) while the file sat in scripts/vitest-failure-baseline.json;
          // the test was wrong, not the implementation. See scoringFormat below, which is the
          // SAME underlying variable and was asserted with the same wrong literal.
          scoring: 'half_ppr',
          playoffTeams: 6,
        }),
      }),
    )
    const leagueCreateArg = tx.league.create.mock.calls[0]?.[0]
    /**
     * Regression guard, deliberately asserted on the captured call arg rather than folded into
     * the `objectContaining` block above: `rosterSize` used to read `rosterSettings['roster_size']`
     * / `rosterSettings['rosterSize']`, two keys no producer under lib/league-defaults or
     * lib/league-concepts has ever written. Every call missed both, the 0 fallback collapsed
     * through `|| null`, and every manual league was created with NULL rosterSize. Verified on
     * prod 2026-08-24: 33 of 34 NULL-rosterSize leagues have leagueSize set, i.e. configured
     * leagues silently missing this one field.
     *
     * A number is not the same claim as a non-zero one — the old `0 || null` collapse means a
     * silent-failure 0 and a real answer would look identical to `expect.any(Number)` alone.
     */
    expect(typeof leagueCreateArg.data.rosterSize).toBe('number')
    expect(leagueCreateArg.data.rosterSize).toBeGreaterThan(0)
    expect(leagueCreateArg.data.settings).toEqual(
      expect.objectContaining({
        foundation_defaults: expect.objectContaining({
          scoring: expect.objectContaining({ scoringTemplateId: 'fb_half_ppr' }),
          draft: expect.objectContaining({ draftType: 'snake' }),
          conceptPreset: expect.objectContaining({ aiEnabledFeatures: expect.any(Array) }),
        }),
      }),
    )

    expect(tx.leagueSettings.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          leagueId: 'league-1',
          draftType: 'snake',
          rounds: 15,
        }),
      }),
    )

    expect(tx.scoringSettingsSnapshot.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          leagueId: 'league-1',
          formatKey: 'redraft',
          // Same value as data.scoring above -- createCanonicalLeagueInTransaction.ts:366 passes
          // the identical `scoringFormat` local into both calls.
          scoringFormat: 'half_ppr',
          templateId: 'fb_half_ppr',
        }),
      }),
    )

    expect(tx.roster.create).toHaveBeenCalledTimes(12)
    expect(tx.leagueTeam.create).toHaveBeenCalledTimes(12)
    expect(tx.leagueTeam.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          leagueId: 'league-1',
          claimedByUserId: 'app-user-1',
          isCommissioner: true,
        }),
      }),
    )
    expect(tx.leagueTeam.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          ownerName: 'Open Team 2',
          teamName: 'Open Team 2',
          isOrphan: true,
        }),
      }),
    )

    expect(tx.redraftLeagueMember.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          leagueId: 'league-1',
          userId: 'app-user-1',
          role: 'COMMISSIONER',
        }),
      }),
    )

    expect(tx.draftSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          leagueId: 'league-1',
          status: 'pre_draft',
          teamCount: 12,
          slotOrder: expect.arrayContaining([
            expect.objectContaining({ slot: 1, rosterId: 'roster-1', open: false }),
            expect.objectContaining({ slot: 2, rosterId: 'roster-2', displayName: 'Open Team 2', open: true }),
          ]),
        }),
      }),
    )

    expect(tx.leagueInvite.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          leagueId: 'league-1',
          createdByRole: 'COMMISSIONER',
          bypassRankGate: false,
        }),
      }),
    )

    expect(tx.redraftLeagueExtendedSettings.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          leagueId: 'league-1',
          allowMemberInviteRankBypass: false,
        }),
      }),
    )

    expect(tx.leagueEntrySlot.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ leagueId: 'league-1', slotNumber: 1, status: 'FILLED', rosterId: 'roster-1' }),
          expect.objectContaining({ leagueId: 'league-1', slotNumber: 12, status: 'OPEN', rosterId: 'roster-12' }),
        ]),
      }),
    )

    expect(tx.findLeagueListing.upsert).toHaveBeenCalledTimes(1)
    const listingArg = tx.findLeagueListing.upsert.mock.calls[0]?.[0]
    expect(listingArg.create.creatorRankLevel).toBe(9)
    expect(listingArg.create.minRankLevel).toBe(6)
    expect(listingArg.create.maxRankLevel).toBe(12)

    const listingBody = JSON.parse(String(listingArg.create.body)) as {
      creatorRankLevel: number
      minRankLevel: number
      maxRankLevel: number
      timezone: string
    }

    expect(listingBody.creatorRankLevel).toBe(9)
    expect(listingBody.minRankLevel).toBe(6)
    expect(listingBody.maxRankLevel).toBe(12)
    expect(listingBody.timezone).toBe('America/New_York')
  })

  it.each([
    ['NFL redraft snake', buildBody(), buildEngine(), null],
    ['NFL dynasty', buildBody({ concept: 'dynasty' }), buildEngine({ leagueFormatId: 'dynasty' }), 'dynasty'],
    [
      'NFL IDP',
      buildBody({ concept: 'idp', scoringPreset: 'fb_idp_ppr' }),
      buildEngine({
        leagueFormatId: 'redraft',
        formatResolution: { modifiers: ['idp'] },
      }),
      'idp',
    ],
    [
      'NCAAF devy',
      buildBody({ concept: 'devy', sport: 'NCAAF', scoringPreset: 'ncaaf_devy_ppr' }),
      buildEngine({ leagueFormatId: 'devy', formatResolution: { modifiers: ['devy', 'taxi'] } }),
      'devy',
    ],
    [
      'NCAAF C2C',
      buildBody({ concept: 'c2c', sport: 'NCAAF', scoringPreset: 'ncaaf_c2c_ppr' }),
      buildEngine({ leagueFormatId: 'c2c', formatResolution: { modifiers: ['c2c', 'taxi'] } }),
      'c2c',
    ],
  ])('creates the required foundation for %s', async (_label, body, engine, specialty) => {
    const tx = buildTx()

    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', body as any, engine as any)

    expect(tx.scoringSettingsSnapshot.create).toHaveBeenCalledTimes(1)
    expect(tx.redraftLeagueChatRoom.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ leagueId: 'league-1', roomType: 'league' }),
      }),
    )
    expect(tx.roster.create).toHaveBeenCalledTimes(12)
    expect(tx.leagueEntrySlot.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({ slotNumber: 1, status: 'FILLED' }),
          expect.objectContaining({ slotNumber: 2, status: 'OPEN' }),
        ]),
      }),
    )

    const dynastyFamily = specialty === 'dynasty' || specialty === 'devy' || specialty === 'c2c'
    if (dynastyFamily) {
      expect(tx.dynastyLeagueConfig.upsert).toHaveBeenCalledTimes(1)
    }
    // A league that holds a rookie draft every year trades its picks by default; the column's own
    // default (false) left every native dynasty league refusing them until someone found the toggle.
    // A redraft league (every case here without a dynasty-family specialty, IDP included) trades its
    // current draft's picks by default too.
    expect(tx.league.create.mock.calls[0]?.[0].data.draftPickTrading).toBe(true)
    if (specialty === 'idp') {
      expect(tx.idpLeagueConfig.upsert).toHaveBeenCalledTimes(1)
    }
    if (specialty === 'devy') {
      expect(tx.devyLeagueConfig.upsert).toHaveBeenCalledTimes(1)
      const draftArg = tx.draftSession.create.mock.calls[0]?.[0]
      expect(draftArg.data.devyConfig).toEqual(expect.objectContaining({ enabled: true }))
    }
    if (specialty === 'c2c') {
      expect(tx.c2CLeagueConfig.upsert).toHaveBeenCalledTimes(1)
      const draftArg = tx.draftSession.create.mock.calls[0]?.[0]
      expect(draftArg.data.c2cConfig).toEqual(expect.objectContaining({ enabled: true }))
    }
  })
})


describe('creation choices persist into runtime records', () => {
  it.each(['none', 'instant'])('persists %s review as immediate trades', async (tradeReviewMode) => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ tradeReviewMode }), buildEngine())
    expect(tx.redraftLeagueExtendedSettings.create.mock.calls[0]?.[0].data.commissionerTradeReviewType).toBe('instant')
    expect(tx.league.create.mock.calls[0]?.[0].data.settings.trade_review_mode).toBe('instant')
  })
  it.each([['snake', true], ['linear', false], ['auction', false]])('applies 3RR only to %s drafts', async (draftType, enabled) => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ draftType, conceptSetup: { thirdRoundReversal: true } }), buildEngine())
    expect(tx.draftSession.create.mock.calls[0]?.[0].data.thirdRoundReversal).toBe(enabled)
    expect(tx.league.create.mock.calls[0]?.[0].data.settings.third_round_reversal).toBe(enabled)
  })
  // 3RR–7RR chosen at create (2026-12-03): the round reaches the draft session and the settings the
  // draft config resolver reads (`draft_reversal_round`). Snake only; a round past the draft is ignored.
  it.each([[3, 3], [5, 5], [7, 7], [99, null], [1, null]])('saves reversal round %s on a snake draft as %s', async (asked, saved) => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ draftType: 'snake', conceptSetup: { thirdRoundReversal: true, reversalRound: asked } }), buildEngine())
    expect(tx.draftSession.create.mock.calls[0]?.[0].data.reversalRound).toBe(saved)
    expect(tx.draftSession.create.mock.calls[0]?.[0].data.thirdRoundReversal).toBe(true)
    expect(tx.league.create.mock.calls[0]?.[0].data.settings.draft_reversal_round).toBe(saved)
  })
  it('a reversal round alone turns reversal on, and is dropped for a linear draft', async () => {
    const snake = buildTx()
    await createCanonicalLeagueInTransaction(snake as any, 'app-user-1', buildBody({ draftType: 'snake', conceptSetup: { reversalRound: 6 } }), buildEngine())
    expect(snake.draftSession.create.mock.calls[0]?.[0].data).toMatchObject({ thirdRoundReversal: true, reversalRound: 6 })
    const linear = buildTx()
    await createCanonicalLeagueInTransaction(linear as any, 'app-user-1', buildBody({ draftType: 'linear', conceptSetup: { reversalRound: 6 } }), buildEngine())
    expect(linear.draftSession.create.mock.calls[0]?.[0].data).toMatchObject({ thirdRoundReversal: false, reversalRound: null })
  })
  it.each([
    ['keeper', false],
    ['best_ball', false],
    // Guillotine drafts like redraft (owner, 2026-11-28: "turn it on for guillotine too").
    ['guillotine', true],
    ['redraft', true],
  ])('a %s league starts with draft pick trading %s', async (leagueFormatId, expected) => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody() as any, buildEngine({ leagueFormatId }) as any)
    expect(tx.league.create.mock.calls[0]?.[0].data.draftPickTrading).toBe(expected)
  })

  it('keeps disabled Best Ball trades disabled', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept: 'best_ball', tradeReviewMode: 'none', conceptSetup: { bestBall: { mode: 'underdog' } } }), buildEngine({ leagueFormatId: 'best_ball' }))
    expect(tx.redraftLeagueExtendedSettings.create.mock.calls[0]?.[0].data.commissionerTradeReviewType).toBe('none')
  })
})


describe('dynasty commissioner choices reach the runtime', () => {
  it('persists startup depth, slots, waiver and playoff choices', async () => {
    const tx = buildTx()
    const setup = { startupRosterDepth: 24, benchCount: 11, irCount: 0, taxiSlots: 3, regularSeasonWeeks: 12, playoffTeamCount: 4, waiverTypeRecommended: 'rolling', faabBudget: 0 }
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept: 'dynasty', conceptSetup: setup }), buildEngine({ leagueFormatId: 'dynasty' }))
    expect(tx.leagueSettings.create.mock.calls[0]?.[0].data.rounds).toBe(24)
    expect(tx.draftSession.create.mock.calls[0]?.[0].data.rounds).toBe(24)
    expect(tx.redraftLeagueDraftProfile.create.mock.calls[0]?.[0].data.rounds).toBe(24)
    expect(tx.leagueWaiverSettings.create.mock.calls[0]?.[0].data).toMatchObject({ waiverType: 'rolling', faabBudget: 0 })
    expect(tx.league.create.mock.calls[0]?.[0].data).toMatchObject({ playoffTeams: 4, playoffStartWeek: 13, settings: { bench_slots: 11, ir_slots: 0, taxi_slots: 3, regular_season_weeks: 12, playoff_team_count: 4 } })
  })
})


/*
 * ⚠ The league row's waiver type defaulted to "rolling" while the engine row ran FAAB, so the
 * commissioner's waiver panel and the constitution described a different league from the one running.
 */
describe('the league row and the waiver engine agree on the waiver type', () => {
  it('a FAAB redraft league writes FAAB and its budget to both', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody(), buildEngine())
    expect(tx.leagueWaiverSettings.create.mock.calls[0]?.[0].data).toMatchObject({ waiverType: 'faab', faabBudget: 100 })
    expect(tx.league.create.mock.calls[0]?.[0].data).toMatchObject({ waiverType: 'faab', waiverBudget: 100 })
  })

  it("a dynasty league's recommended rolling waivers reach the league row too", async () => {
    const tx = buildTx()
    const setup = { waiverTypeRecommended: 'rolling' }
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept: 'dynasty', conceptSetup: setup }), buildEngine({ leagueFormatId: 'dynasty' }))
    expect(tx.leagueWaiverSettings.create.mock.calls[0]?.[0].data.waiverType).toBe('rolling')
    expect(tx.league.create.mock.calls[0]?.[0].data.waiverType).toBe('rolling')
  })

  it('[control] zombie keeps its first-come override on the league row', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept: 'zombie', sport: 'NBA' }), buildEngine({ leagueFormatId: 'zombie' }))
    expect(tx.league.create.mock.calls[0]?.[0].data).toMatchObject({ waiverType: 'fcfs', waiverHours: 0 })
  })
})

/*
 * 🛑 A ZOMBIE LEAGUE WAS CREATED WITH `leagueVariant: null`. The Zombie tab, its landing, the trades tab
 * and Chimmy's zombie context all key on the variant, so a new zombie league looked like plain redraft.
 */
describe('zombie leagues carry their variant', () => {
  it('writes leagueVariant "zombie" for an NBA zombie league', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept: 'zombie', sport: 'NBA' }), buildEngine({ leagueFormatId: 'zombie' }))
    expect(tx.league.create.mock.calls[0]?.[0].data).toMatchObject({ leagueType: 'zombie', leagueVariant: 'zombie' })
  })

  it('[control] a plain redraft league still carries no variant', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody(), buildEngine())
    expect(tx.league.create.mock.calls[0]?.[0].data.leagueVariant).toBeNull()
  })
})


/*
 * 🛑 A DYNASTY LEAGUE WITH NO CHOSEN SEASON LENGTH GOT 14 WEEKS IN EVERY SPORT. For NBA/NHL/MLB that
 * sized the season at 14 + 3 playoff rounds — mid-February for the NBA — while the league's playoff
 * start came from the sport's own shape, past the season's end. The fallback now reads
 * `dailySportSeasonShape.ts`, the same table the playoff start does; NFL keeps 14.
 */
describe('dynasty regular-season fallback is sport-aware', () => {
  it.each([
    ['NBA', 22],
    ['NHL', 24],
    ['MLB', 23],
    ['NFL', 14],
  ])('%s dynasty with no regularSeasonWeeks stores %i', async (sport, weeks) => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(
      tx as any,
      'app-user-1',
      buildBody({ concept: 'dynasty', sport, scoringPreset: undefined, conceptSetup: {} }),
      buildEngine({ leagueFormatId: 'dynasty' }),
    )
    const upsert = tx.dynastyLeagueConfig.upsert.mock.calls[0]?.[0]
    expect(upsert.create.regularSeasonWeeks).toBe(weeks)
    expect(upsert.update.regularSeasonWeeks).toBe(weeks)
    // The stored length and the league's playoff start describe ONE season: playoffs follow it.
    if (sport !== 'NFL') expect(tx.league.create.mock.calls[0]?.[0].data.playoffStartWeek).toBe(weeks + 1)
  })

  // The taxi squad size has two stores; lineup validation and the rookie taxi placement read the column.
  it.each([
    ['NBA', {}, 4],
    ['NFL', { taxiSlots: 6 }, 6],
    ['NHL', { taxiSlots: 6 }, 6], // every sport has a taxi squad since 2026-11-30
    ['MLB', {}, 4], // nothing chosen: the 4-spot default
  ])('%s dynasty writes the taxi squad size to the league column as well as the config', async (sport, conceptSetup, slots) => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(
      tx as any,
      'app-user-1',
      buildBody({ concept: 'dynasty', sport, scoringPreset: undefined, conceptSetup }),
      buildEngine({ leagueFormatId: 'dynasty' }),
    )
    expect(tx.dynastyLeagueConfig.upsert.mock.calls[0]?.[0].create.taxiSlots).toBe(slots)
    // With nothing chosen, eligibility 1: rookies only, in the columns the taxi checks read (lib/taxi/taxiEligibilitySync.ts).
    expect(tx.league.update).toHaveBeenCalledWith({ where: { id: 'league-1' }, data: { taxiSlots: slots, taxiAllowNonRookies: false } })
  })

  it('the taxi eligibility the league chose reaches the columns the taxi checks read', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(
      tx as any,
      'app-user-1',
      buildBody({ concept: 'dynasty', sport: 'NHL', scoringPreset: undefined, conceptSetup: { taxiSlots: 4, taxiEligibilityYears: 2 } }),
      buildEngine({ leagueFormatId: 'dynasty' }),
    )
    expect(tx.dynastyLeagueConfig.upsert.mock.calls[0]?.[0].create.taxiEligibilityYears).toBe(2)
    expect(tx.league.update).toHaveBeenCalledWith({ where: { id: 'league-1' }, data: { taxiSlots: 4, taxiAllowNonRookies: true, taxiYearsLimit: 1 } })
  })

  it('[control] a commissioner-chosen length still wins', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(
      tx as any,
      'app-user-1',
      buildBody({ concept: 'dynasty', sport: 'NBA', scoringPreset: undefined, conceptSetup: { regularSeasonWeeks: 19 } }),
      buildEngine({ leagueFormatId: 'dynasty' }),
    )
    expect(tx.dynastyLeagueConfig.upsert.mock.calls[0]?.[0].create.regularSeasonWeeks).toBe(19)
  })
})

/*
 * NHL category leagues. The preset row decides the mode; the league stores the three settings the
 * category engine reads, and locks one lineup per week like every other category league here.
 */
describe('NHL category leagues are created as category leagues', () => {
  const settingsOf = (tx: ReturnType<typeof buildTx>) => tx.league.create.mock.calls[0]?.[0].data.settings

  it.each([
    ['nhl_cats_each', 'h2h_category', 'each'],
    ['nhl_cats_most', 'h2h_category', 'most'],
    ['nhl_cats_roto', 'roto', 'roto'],
  ])('%s stores %s / nhl_standard / %s, and locks weekly where there is no per-day storage', async (scoringPreset, mode, recordMode) => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ sport: 'NHL', scoringPreset }), buildEngine())
    expect(settingsOf(tx)).toMatchObject({
      scoring_mode: mode,
      category_preset_id: 'nhl_standard',
      category_record_mode: recordMode,
      sportConfig: { lineupLockType: 'first_game_of_week' },
    })
  })

  it('a rotisserie league has no playoffs', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ sport: 'NHL', scoringPreset: 'nhl_cats_roto' }), buildEngine())
    expect(tx.league.create.mock.calls[0]?.[0].data).toMatchObject({ playoffTeams: 0, playoffStartWeek: null })
  })

  it('[control] an NHL points league stays points, with its own lineup lock', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ sport: 'NHL', scoringPreset: 'nhl_points' }), buildEngine())
    expect(settingsOf(tx).scoring_mode).toBe('points')
    expect(settingsOf(tx).category_preset_id).toBeNull()
    expect(settingsOf(tx).sportConfig?.lineupLockType).not.toBe('first_game_of_week')
  })

  it('refuses a category preset outside redraft, dynasty or keeper', async () => {
    const tx = buildTx()
    await expect(
      createCanonicalLeagueInTransaction(
        tx as any,
        'app-user-1',
        buildBody({ concept: 'guillotine', sport: 'NHL', scoringPreset: 'nhl_cats_each' }),
        buildEngine({ leagueFormatId: 'guillotine' }),
      ),
    ).rejects.toThrow(/NHL category scoring requires redraft, dynasty or keeper/)
  })
})

describe('a new Guilly league', () => {
  it('🛑 does not write the six old rule columns that nothing reads (audit finding 2.9)', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept: 'guillotine', sport: 'NFL' }), buildEngine({ leagueFormatId: 'guillotine' }))
    const data = tx.league.create.mock.calls[0]?.[0].data
    // [control] what the endgame reads is still written.
    expect(data).toMatchObject({ guillotineEndgame: 'last_team_standing', guillotineEndgameThreshold: 1 })
    for (const column of ['guillotineEliminationsPerPeriod', 'guillotineProtectedWeek1', 'guillotineTiebreaker', 'guillotineSamePeriodPickups', 'guillotineWaiverDelay', 'guillotineFinalStageScoring']) {
      expect(data, column).not.toHaveProperty(column)
    }
  })
})

/*
 * Daily lineups are the default for a NEW NBA or NHL redraft points league (owner, 2026-10-27), and
 * only once the per-day tables exist — the same gate the commissioner's switch uses. Category and roto leagues
 * joined on 2027-01-02, and the commissioner may pick daily, weekly or Lock-In on the create screen.
 */
describe('new NBA and NHL redraft leagues start in daily lineups', () => {
  const settingsOf = (tx: ReturnType<typeof buildTx>) => tx.league.create.mock.calls[0]?.[0].data.settings
  const withTables = (ok: boolean) => Object.assign(buildTx(), { $queryRaw: vi.fn(async () => [{ ok }]) })

  it.each([
    ['NBA', 'nba_points'],
    ['NHL', 'nhl_points'],
    // Owner, 2026-11-29: MLB and NCAAB start daily too (MLB was the weekly control until then).
    ['MLB', 'mlb_points'],
    ['NCAAB', undefined],
  ])('%s points league is created daily', async (sport, scoringPreset) => {
    const { readLineupMode } = await import('@/lib/redraft/lineupModeSwitch')
    const tx = withTables(true)
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ sport, scoringPreset }), buildEngine())
    expect(settingsOf(tx).sportConfig).toMatchObject({ lineupLockType: 'daily', dailyLineupsEnabled: true })
    expect(readLineupMode(settingsOf(tx), sport)).toBe('daily')
  })

  it.each([
    ['NCAAF', undefined, 'redraft'],
    ['NFL', 'fb_half_ppr', 'redraft'],
    ['NBA', 'nba_points', 'dynasty'],
  ])('[control] %s %s %s stays weekly', async (sport, scoringPreset, concept) => {
    const { readLineupMode } = await import('@/lib/redraft/lineupModeSwitch')
    const tx = withTables(true)
    await createCanonicalLeagueInTransaction(
      tx as any,
      'app-user-1',
      buildBody({ sport, scoringPreset, concept }),
      buildEngine({ leagueFormatId: concept }),
    )
    expect(settingsOf(tx).sportConfig?.dailyLineupsEnabled).not.toBe(true)
    expect(readLineupMode(settingsOf(tx), sport)).toBe('weekly')
  })

  it.each([
    ['NBA', 'nba_9cat', 'redraft'],
    ['NBA', 'nba_9cat_roto', 'keeper'],
    ['NHL', 'nhl_cats_each', 'redraft'],
    ['NHL', 'nhl_cats_roto', 'dynasty'],
    ['MLB', 'mlb_5x5_most', 'dynasty'],
    ['MLB', 'mlb_5x5_roto', 'redraft'],
    ['MLB', 'mlb_6x6_roto', 'keeper'],
  ])('🛑 %s %s %s is created daily: category and roto leagues no longer lock for the week', async (sport, scoringPreset, concept) => {
    const { readLineupMode } = await import('@/lib/redraft/lineupModeSwitch')
    const tx = withTables(true)
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ sport, scoringPreset, concept }), buildEngine({ leagueFormatId: concept }))
    expect(readLineupMode(settingsOf(tx), sport)).toBe('daily')
    expect(settingsOf(tx).scoring_mode).toBe(scoringPreset.endsWith('roto') ? 'roto' : 'h2h_category')
  })

  it.each([
    ['NBA', 'nba_9cat', 'redraft', 'weekly', { lineupLockType: 'first_game_of_week', dailyLineupsEnabled: false }],
    ['NBA', 'nba_9cat', 'redraft', 'lock_in', { lineupLockType: 'daily', dailyLineupsEnabled: true, gamesCountMode: 'lock_in' }],
    ['MLB', 'mlb_5x5_roto', 'redraft', 'weekly', { lineupLockType: 'first_game_of_week', dailyLineupsEnabled: false }],
    ['NHL', 'nhl_points', 'dynasty', 'daily', { lineupLockType: 'daily', dailyLineupsEnabled: true }],
    ['NBA', 'nba_points', 'redraft', 'weekly', { dailyLineupsEnabled: false }],
  ])('%s %s %s: the commissioner picked %s', async (sport, scoringPreset, concept, lineupMode, stored) => {
    const { readLineupMode } = await import('@/lib/redraft/lineupModeSwitch')
    const tx = withTables(true)
    await createCanonicalLeagueInTransaction(
      tx as any, 'app-user-1', buildBody({ sport, scoringPreset, concept, conceptSetup: { lineupMode } }), buildEngine({ leagueFormatId: concept }),
    )
    expect(settingsOf(tx).sportConfig).toMatchObject(stored)
    expect(readLineupMode(settingsOf(tx), sport)).toBe(lineupMode)
  })

  it('a dynasty best ball league sets its own lineups, so it is not put on daily', async () => {
    const tx = withTables(true)
    await createCanonicalLeagueInTransaction(
      tx as any, 'app-user-1',
      buildBody({ sport: 'NBA', scoringPreset: 'nba_9cat', concept: 'dynasty', conceptSetup: { dynastyBestBall: true } }),
      buildEngine({ leagueFormatId: 'dynasty' }),
    )
    expect(settingsOf(tx).sportConfig?.dailyLineupsEnabled).not.toBe(true)
  })

  it('stays weekly while the per-day tables are missing', async () => {
    const { readLineupMode } = await import('@/lib/redraft/lineupModeSwitch')
    for (const tx of [withTables(false), buildTx()]) {
      await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ sport: 'NBA', scoringPreset: 'nba_points' }), buildEngine())
      expect(readLineupMode(settingsOf(tx), 'NBA')).toBe('weekly')
    }
  })
})

describe('waivers clear at league time (owner, 2026-11-25)', () => {
  it('a Pacific redraft league clears Wednesday 3:00 AM Pacific, and its UTC engine fields say the same moment', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    try {
      const tx = buildTx()
      await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ timezone: 'America/Los_Angeles' }), buildEngine())
      const settings = (tx.league.create.mock.calls[0]![0] as { data: { settings: Record<string, unknown> } }).data.settings
      expect(settings.af_waiver_clear_local).toEqual({ days: [3], hour: 3, minute: 0 })
      // 3:00 AM PST = 11:00 UTC, still Wednesday.
      expect(tx.leagueWaiverSettings.create.mock.calls[0]![0]).toMatchObject({
        data: { processingDayOfWeek: 3, processingTimeUtc: '11:00' },
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('formats not yet moved keep their UTC schedule', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept: 'dynasty' }), buildEngine({ leagueFormatId: 'dynasty' }))
    const settings = (tx.league.create.mock.calls[0]![0] as { data: { settings: Record<string, unknown> } }).data.settings
    expect(settings).not.toHaveProperty('af_waiver_clear_local')
  })
})

/*
 * 2026-11-24: a wizard C2C league had no variant, so no C2C surface saw it; its college sport was stored as
 * the pro sport; and a new NFL devy league's college lineup scores.
 */
describe('C2C and devy leagues carry what their college side needs', () => {
  it.each([
    ['NFL', 'fb_half_ppr', 'NCAAF', 'separate'],
    ['NBA', 'nba_points', 'NCAAB', 'unified'],
  ])('%s C2C (%s): variant c2c, college sport %s, standings %s', async (sport, scoringPreset, collegeSport, standingsModel) => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept: 'c2c', sport, scoringPreset }), buildEngine({ leagueFormatId: 'c2c' }))
    expect(tx.league.create.mock.calls[0]?.[0].data).toMatchObject({ leagueType: 'c2c', leagueVariant: 'c2c' })
    const created = tx.c2CLeagueConfig.upsert.mock.calls[0]?.[0].create
    expect(created).toMatchObject({ collegeSports: [collegeSport], standingsModel })
  })

  it('[control] a college-sport C2C league keeps no variant', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept: 'c2c', sport: 'NCAAF', scoringPreset: 'ncaaf_c2c_ppr' }), buildEngine({ leagueFormatId: 'c2c' }))
    expect(tx.league.create.mock.calls[0]?.[0].data.leagueVariant).toBeNull()
  })

  /* 2026-12-11: the wizard sends `taxiSlots`; both configs read only `taxiSize`, so the chosen size was dropped. */
  it.each(['c2c', 'devy'] as const)('%s keeps the taxi squad size the wizard sent', async (concept) => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept, sport: 'NFL', scoringPreset: 'fb_half_ppr', conceptSetup: { taxiSlots: 9 } }), buildEngine({ leagueFormatId: concept }))
    const store = concept === 'c2c' ? tx.c2CLeagueConfig : tx.devyLeagueConfig
    expect(store.upsert.mock.calls[0]?.[0].create.taxiSize).toBe(9)
  })

  it('[control] an explicit taxiSize still wins over taxiSlots', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept: 'c2c', sport: 'NFL', scoringPreset: 'fb_half_ppr', conceptSetup: { taxiSize: 3, taxiSlots: 9 } }), buildEngine({ leagueFormatId: 'c2c' }))
    expect(tx.c2CLeagueConfig.upsert.mock.calls[0]?.[0].create.taxiSize).toBe(3)
  })

  it('a new NFL devy league starts with college scoring on', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody({ concept: 'devy', sport: 'NFL', scoringPreset: 'fb_half_ppr' }), buildEngine({ leagueFormatId: 'devy' }))
    expect(tx.league.create.mock.calls[0]?.[0].data.settings).toMatchObject({ devy_college_scoring: true })
  })
})

describe('the invite link fits the league', () => {
  it('allows every team twice over, never under 50 (a 180-team league needs more than 50 claims)', async () => {
    const { inviteMaxUsesFor } = await import('@/lib/league-creation/canonical/createCanonicalLeagueInTransaction')
    expect(inviteMaxUsesFor(12)).toBe(50)
    expect(inviteMaxUsesFor(180)).toBe(360)
    expect(inviteMaxUsesFor(Number.NaN)).toBe(50)
  })
})

describe('a new dynasty league starts with a trade deadline (owner, 2026-12-02)', () => {
  const create = async (body: Record<string, unknown>, formatId: string) => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', buildBody(body), buildEngine({ leagueFormatId: formatId }))
    return tx.league.create.mock.calls[0]?.[0].data as { tradeDeadlineWeek?: number | null; playoffStartWeek?: number | null }
  }

  it.each([
    ['NFL', 'dynasty'],
    ['NBA', 'dynasty'],
    ['NHL', 'dynasty'],
    ['MLB', 'dynasty'],
    ['NFL', 'devy'],
    ['NFL', 'c2c'],
  ])('%s %s: three weeks before its own playoffs, as a redraft league', async (sport, formatId) => {
    const data = await create({ concept: formatId, sport, scoringPreset: undefined }, formatId)
    expect(data.playoffStartWeek).toBeGreaterThan(3)
    expect(data.tradeDeadlineWeek).toBe((data.playoffStartWeek as number) - 3)
  })

  it('a roto dynasty league has no playoffs, so no deadline', async () => {
    const data = await create({ concept: 'dynasty', sport: 'NHL', scoringPreset: 'nhl_cats_roto' }, 'dynasty')
    expect(data.tradeDeadlineWeek).toBeUndefined()
  })
})

/*
 * A Pirate League closes trades three weeks before its own playoffs, like the redraft or keeper league it is fitted
 * as. Two kinds were created with no deadline at all, so their trades stayed open through the playoffs:
 *  - every NCAAF one (college football has its own playoff window, so the league gets no fitted bracket shape);
 *  - every Pirate Best Ball (it plays a weekly head-to-head bracket, with trades on).
 * The fallback that covers a redraft or keeper league in that position named those two formats and not Pirate.
 */
describe('a new Pirate League starts with a trade deadline, in every sport and base format', () => {
  const create = async (sport: string, baseFormat: string) => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(
      tx as any,
      'app-user-1',
      buildBody({ concept: 'pirate', sport, teamCount: 12, scoringPreset: undefined, conceptSetup: { pirate: { baseFormat, protectionLimit: 3 } } }),
      buildEngine({ leagueFormatId: 'pirate' }),
    )
    return tx.league.create.mock.calls[0]?.[0].data as { tradeDeadlineWeek?: number | null; playoffStartWeek?: number | null; leagueType?: string; leagueVariant?: string | null }
  }
  const SPORTS = ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER']

  it.each(SPORTS.flatMap((sport) => ['redraft', 'keeper', 'best_ball'].map((base) => [sport, base] as const)))(
    '%s Pirate %s: three weeks before its own playoffs',
    async (sport, base) => {
      const data = await create(sport, base)
      expect(data.leagueVariant).toBe('pirate')
      expect(data.playoffStartWeek).toBeGreaterThan(3)
      expect(data.tradeDeadlineWeek).toBe((data.playoffStartWeek as number) - 3)
    },
  )

  it('is stored under the league type the rest of the app reads: pirate, keeper or best_ball', async () => {
    expect((await create('NFL', 'redraft')).leagueType).toBe('pirate')
    expect((await create('NFL', 'keeper')).leagueType).toBe('keeper')
    expect((await create('NFL', 'best_ball')).leagueType).toBe('best_ball')
  })
})

/**
 * Third-round reversal is OFF by default for a best ball league made through the API or an older path (owner,
 * 2026-12-04, best ball audit section 4 item 4). `getDefaultBestBallSettings` used to switch it on for every NFL snake
 * league, so the same league started reversed here and not in the wizard.
 */
describe('best ball third-round reversal: off unless asked', () => {
  const bestBallBody = (bestBall: Record<string, unknown> = { mode: 'standard' }, extra: Record<string, unknown> = {}) =>
    buildBody({ concept: 'best_ball', tradeReviewMode: 'none', draftType: 'snake', conceptSetup: { bestBall, ...extra } })
  const session = (tx: ReturnType<typeof buildTx>) => tx.draftSession.create.mock.calls[0]?.[0].data
  const settings = (tx: ReturnType<typeof buildTx>) => tx.league.create.mock.calls[0]?.[0].data.settings as Record<string, unknown>

  it('an NFL snake best ball league with no reversal asked for drafts a plain snake', async () => {
    const tx = buildTx()
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', bestBallBody(), buildEngine({ leagueFormatId: 'best_ball' }))
    expect(session(tx)).toMatchObject({ thirdRoundReversal: false, reversalRound: null })
    expect(settings(tx)).toMatchObject({ draft_third_round_reversal: false, third_round_reversal: false })
  })

  it('even when the preset snapshot still carries the old "on"', async () => {
    const tx = buildTx()
    const engine = buildEngine({ leagueFormatId: 'best_ball', settingsSnapshot: { draft_third_round_reversal: true, draftSettings: { thirdRoundReversal: true } } })
    await createCanonicalLeagueInTransaction(tx as any, 'app-user-1', bestBallBody(), engine)
    expect(session(tx).thirdRoundReversal).toBe(false)
    expect((settings(tx).draftSettings as Record<string, unknown>).thirdRoundReversal).toBe(false)
  })

  it('a caller that asks gets it, in the best ball block or at the top level (positive control)', async () => {
    const nested = buildTx()
    await createCanonicalLeagueInTransaction(nested as any, 'app-user-1', bestBallBody({ mode: 'standard', thirdRoundReversal: true }), buildEngine({ leagueFormatId: 'best_ball' }))
    expect(session(nested).thirdRoundReversal).toBe(true)
    const round = buildTx()
    await createCanonicalLeagueInTransaction(round as any, 'app-user-1', bestBallBody({ mode: 'standard' }, { reversalRound: 5 }), buildEngine({ leagueFormatId: 'best_ball' }))
    expect(session(round)).toMatchObject({ thirdRoundReversal: true, reversalRound: 5 })
  })
})
