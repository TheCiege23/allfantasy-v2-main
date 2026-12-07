// @vitest-environment node
/**
 * Owner 2026-11-30, dynasty waivers by season phase:
 *  - a new league: no claims and no adds before its draft;
 *  - year two and later: the commissioner picks "open after the rookie draft" (the default), "stay open",
 *    or "open on a date"; while open, waivers run exactly as in season.
 *
 * Measured before this change: a year-two league went back to `pre_draft` the moment its rookie draft was
 * created (createNextLeagueDraft), and the waiver gate read that exactly like a brand-new league — every
 * claim refused with "closed until the draft is complete" — while it was fully open in the weeks before.
 * No commissioner choice existed; the Offseason rule on the Waivers tab was ignored for dynasty.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  league: {} as Record<string, unknown>,
  config: null as Record<string, unknown> | null,
  latest: null as null | { id: string; status: string; createdAt: Date; updatedAt: Date },
  completed: 0,
  previousSeasonEnd: null as Date | null,
  draft: null as null | { status: string; createdAt: Date; draftModeLabel?: string },
  completedRookie: null as null | { status: string; createdAt: Date; draftModeLabel: string },
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => h.league },
    leagueWaiverSettings: { findUnique: async () => (h.config ? { waiverEngineConfig: h.config } : null) },
    redraftSeason: {
      findFirst: async (args: { where: { status?: string } }) => args.where.status === 'complete'
        ? h.previousSeasonEnd && { updatedAt: h.previousSeasonEnd }
        : h.latest,
      count: async () => h.completed,
    },
    draftSession: {
      findFirst: async (args: { where: { draftModeLabel?: { in: string[] }; createdAt?: { gte: Date } } }) => {
        if (!args.where.draftModeLabel) return h.draft
        const rookie = h.completedRookie
        return rookie && args.where.draftModeLabel.in.includes(rookie.draftModeLabel) &&
          rookie.createdAt >= args.where.createdAt!.gte ? rookie : null
      },
    },
  },
}))

import { loadWaiverPhaseContext, loadWaiverPhasePolicy } from '@/lib/waiver-wire/season-phase-gate'
import { dynastyWaiverOpensAt, resolveWaiverPhasePolicy } from '@/lib/waiver-wire/season-phase-policy'
import { hubWaiverEngineConfigPatch, parseHubWaiverOptions } from '@/lib/waiver-wire/hub-waiver-options'

const SHELL_CREATED = new Date('2026-02-20T12:00:00Z')
const dynasty = (lifecycleState: string) => ({
  lifecycleState, status: lifecycleState, leagueType: 'dynasty', isDynasty: true, platform: 'allfantasy', settings: {}, timezone: 'America/New_York',
})

/** A year-two league whose rookie draft has been created and not yet run. */
function rookieDraftPending() {
  h.league = dynasty('pre_draft')
  h.completed = 1
  h.latest = { id: 's2027', status: 'setup', createdAt: SHELL_CREATED, updatedAt: SHELL_CREATED }
  h.draft = { status: 'pre_draft', createdAt: new Date('2026-02-21T00:00:00Z') }
}

beforeEach(() => {
  h.config = null
  h.previousSeasonEnd = SHELL_CREATED
  h.completedRookie = null
  rookieDraftPending()
})

describe('a year-two dynasty league waiting for its rookie draft', () => {
  it('defaults to "open after the rookie draft": closed, and says why', async () => {
    const policy = await loadWaiverPhasePolicy('L', null)
    expect(policy).toMatchObject({ phase: 'offseason', claimsAllowed: false, immediateAddsAllowed: false, code: 'dynasty_until_rookie_draft' })
    expect(policy.reason).toMatch(/^Waiver claims are closed until this season’s rookie draft is complete/)
  })

  it('"stay open" lets claims and adds through while the rookie draft is pending', async () => {
    h.config = { dynasty_offseason_waivers: 'open' }
    expect(await loadWaiverPhasePolicy('L', null)).toMatchObject({ claimsAllowed: true, immediateAddsAllowed: true, firstComeAdds: false, code: null })
  })

  it('opens once the rookie draft is complete', async () => {
    h.completedRookie = { status: 'completed', createdAt: new Date('2026-02-21T00:00:00Z'), draftModeLabel: 'rookie' }
    h.draft = h.completedRookie
    expect(await loadWaiverPhasePolicy('L', null)).toMatchObject({ claimsAllowed: true, immediateAddsAllowed: true, code: null })
  })

  it('a completed draft from LAST year does not count as this year’s rookie draft', async () => {
    h.league = dynasty('offseason')
    h.draft = { status: 'completed', createdAt: new Date('2025-08-01T00:00:00Z') }
    expect((await loadWaiverPhasePolicy('L', null)).code).toBe('dynasty_until_rookie_draft')
  })

  it('stays closed while the rookie draft is being picked, whatever the rule', async () => {
    h.league = dynasty('drafting')
    h.config = { dynasty_offseason_waivers: 'open' }
    expect(await loadWaiverPhasePolicy('L', null)).toMatchObject({ claimsAllowed: false, code: 'pre_draft_locked' })
  })

  it('"open on a date": closed before the day, open from it, in the league’s time zone', async () => {
    h.config = { dynasty_offseason_waivers: 'on_date', dynasty_waivers_open_date: '05-01' }
    const before = await loadWaiverPhaseContext('L', new Date('2026-05-01T03:59:00Z'))
    const policy = resolveWaiverPhasePolicy({ ...before, eliminated: null })
    expect(policy).toMatchObject({ claimsAllowed: false, code: 'dynasty_until_date' })
    expect(policy.reason).toBe('Waiver claims are closed for the offseason until May 1; player adds open then too.')
    const after = await loadWaiverPhaseContext('L', new Date('2026-05-01T04:00:00Z'))
    expect(resolveWaiverPhasePolicy({ ...after, eliminated: null })).toMatchObject({ claimsAllowed: true, code: null })
  })

  it('keeps an already-open date when the rookie draft shell is created later', async () => {
    h.config = { dynasty_offseason_waivers: 'on_date', dynasty_waivers_open_date: '05-01' }
    h.latest = { id: 's2027', status: 'setup', createdAt: new Date('2026-05-10T12:00:00Z'), updatedAt: new Date('2026-05-10T12:00:00Z') }
    const context = await loadWaiverPhaseContext('L', new Date('2026-05-11T12:00:00Z'))
    expect(resolveWaiverPhasePolicy({ ...context, eliminated: null })).toMatchObject({ claimsAllowed: true, code: null })
  })

  it('does not treat a supplemental draft as the annual rookie draft', async () => {
    h.draft = { status: 'completed', createdAt: new Date('2026-02-21T00:00:00Z'), draftModeLabel: 'supplemental' }
    expect((await loadWaiverPhasePolicy('L', null)).code).toBe('dynasty_until_rookie_draft')
  })

  it('keeps waivers open when an unrelated draft follows the completed rookie draft', async () => {
    h.completedRookie = { status: 'completed', createdAt: new Date('2026-02-21T00:00:00Z'), draftModeLabel: 'rookie' }
    h.draft = { status: 'pre_draft', createdAt: new Date('2026-02-22T00:00:00Z'), draftModeLabel: 'dispersal' }
    expect((await loadWaiverPhasePolicy('L', null)).claimsAllowed).toBe(true)
  })

  it('moves while open are the in-season kind, never the redraft offseason FCFS', async () => {
    h.config = { dynasty_offseason_waivers: 'open', offseason_waiver_rules: 'fcfs' }
    expect((await loadWaiverPhasePolicy('L', null)).firstComeAdds).toBe(false)
  })
})

describe('what did not change', () => {
  it('a brand-new dynasty league is closed before its first draft', async () => {
    h.league = dynasty('pre_draft')
    h.completed = 0
    h.latest = null
    h.config = { dynasty_offseason_waivers: 'open' }
    expect(await loadWaiverPhasePolicy('L', null)).toMatchObject({ phase: 'pre_draft', claimsAllowed: false, code: 'pre_draft_locked' })
  })

  it('a dynasty league in season is open', async () => {
    h.league = dynasty('in_season')
    h.latest = { id: 's', status: 'active', createdAt: SHELL_CREATED, updatedAt: SHELL_CREATED }
    expect(await loadWaiverPhasePolicy('L', null)).toMatchObject({ phase: 'regular', claimsAllowed: true })
  })

  it('a redraft offseason still follows the redraft rule', async () => {
    h.league = { ...dynasty('offseason'), leagueType: 'redraft', isDynasty: false }
    h.config = { offseason_waiver_rules: 'fcfs' }
    expect(await loadWaiverPhasePolicy('L', null)).toMatchObject({ code: 'offseason_fcfs', immediateAddsAllowed: true, claimsAllowed: false })
  })
})

describe('the opening date', () => {
  it('is the first such day on or after the offseason began', () => {
    expect(dynastyWaiverOpensAt({ monthDay: '05-01', offseasonStartedAt: new Date('2026-02-15T00:00:00Z'), timeZone: 'America/New_York' })?.toISOString())
      .toBe('2026-05-01T04:00:00.000Z')
    // An MLB offseason starting in October opens the NEXT May.
    expect(dynastyWaiverOpensAt({ monthDay: '05-01', offseasonStartedAt: new Date('2026-10-05T00:00:00Z'), timeZone: 'America/New_York' })?.toISOString())
      .toBe('2027-05-01T04:00:00.000Z')
  })

  it('counts the day the offseason began, and Feb 29 in a common year opens Mar 1', () => {
    expect(dynastyWaiverOpensAt({ monthDay: '02-15', offseasonStartedAt: new Date('2026-02-15T22:00:00Z'), timeZone: 'America/New_York' })?.toISOString())
      .toBe('2026-02-15T05:00:00.000Z')
    expect(dynastyWaiverOpensAt({ monthDay: '02-29', offseasonStartedAt: new Date('2026-01-10T00:00:00Z'), timeZone: 'UTC' })?.toISOString())
      .toBe('2026-03-01T00:00:00.000Z')
  })
})

describe('the commissioner setting saves', () => {
  it('accepts the three rules and a real month and day', () => {
    const parsed = parseHubWaiverOptions({ waiverDynastyOffseasonRule: 'on_date', waiverDynastyOpenDate: '04-30' }, { budget: 100 })
    expect(parsed.ok && hubWaiverEngineConfigPatch(parsed.options)).toEqual({ dynasty_offseason_waivers: 'on_date', dynasty_waivers_open_date: '04-30' })
  })

  it.each([
    [{ waiverDynastyOffseasonRule: 'whenever' }],
    [{ waiverDynastyOpenDate: '02-30' }],
    [{ waiverDynastyOpenDate: '13-01' }],
    [{ waiverDynastyOpenDate: '4-1' }],
  ])('refuses %j', (body) => {
    expect(parseHubWaiverOptions(body, { budget: 100 }).ok).toBe(false)
  })
})
