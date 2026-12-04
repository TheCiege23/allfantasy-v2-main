import { placeIssue } from '@/lib/create-league-v2/step-validation'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyzeCreateLeagueCompletion, getConceptDefaultNotes, isFormComplete } from '@/lib/create-league-v2/form-completion'
import { DEFAULT_V2_STATE, getDefaultDynastySetup } from '@/lib/create-league-v2/state'
import {
  getDefaultTeamCount,
  getDraftTypeOptions,
  getScoringPresetOptionsForSelection,
  getTeamCountOptions,
} from '@/lib/create-league-v2/rules-engine'
import { normalizeLegacyManualCreateBody, finalizeCanonicalCreatePayload } from '@/lib/league-creation/normalizeCreateLeaguePayload'
import { setClientLeagueCreateOptionsCatalog } from '@/lib/create-league-v2/options-catalog-client'
import { LEAGUE_CREATE_OPTIONS_CATALOG_V1 } from '@/lib/league-creation/options-catalog-seed-data'
import { SURVIVOR_CREATE_CAST_SIZES } from '@/lib/league-creation-wizard/sport-team-limits'

function baseValidRedraft() {
  return {
    ...DEFAULT_V2_STATE,
    leagueType: 'redraft' as const,
    idpSelected: false,
    scoringPresetId: 'fb_half_ppr',
    name: "Commissioner's Test League",
    teamCount: 12,
    draftType: 'snake' as const,
    draftDate: '2026-08-30',
    draftTime: '20:00',
    privacy: 'private' as const,
    tournamentPoolSize: 32,
  }
}

describe('form-completion', () => {
  it('Redraft: valid baseline passes', () => {
    const s = baseValidRedraft()
    expect(analyzeCreateLeagueCompletion(s)).toEqual([])
    expect(isFormComplete(s)).toBe(true)
  })

  it('flags missing league name', () => {
    const s = { ...baseValidRedraft(), name: 'ab' }
    const codes = analyzeCreateLeagueCompletion(s).map((i) => i.code)
    expect(codes).toContain('league_name_invalid')
  })

  it('flags invalid draft type for concept', () => {
    const s = { ...baseValidRedraft(), draftType: 'not_a_draft' as never }
    expect(analyzeCreateLeagueCompletion(s).some((i) => i.code === 'draft_invalid')).toBe(true)
  })

  it('flags scoring preset not in filtered list', () => {
    const s = { ...baseValidRedraft(), scoringPresetId: 'nba_points' }
    expect(analyzeCreateLeagueCompletion(s).some((i) => i.code === 'scoring_invalid')).toBe(true)
  })

  it('Dynasty advanced: scheduled draft needs date', () => {
    const s = {
      ...baseValidRedraft(),
      leagueType: 'dynasty' as const,
      dynasty: {
        ...getDefaultDynastySetup('NFL', 'snake'),
        draftMode: 'scheduled' as const,
        draftDateUtc: '',
      },
    }
    expect(analyzeCreateLeagueCompletion(s).some((i) => i.code === 'dynasty_draft_date')).toBe(true)
  })

  it('Dynasty: an Offline startup draft can be chosen', () => {
    for (const sport of ['NFL', 'NBA', 'NHL', 'MLB'] as const) {
      expect(getDraftTypeOptions('dynasty', sport).map((o) => o.id)).toContain('offline')
    }
    const s = {
      ...baseValidRedraft(),
      leagueType: 'dynasty' as const,
      draftType: 'offline' as const,
      dynasty: getDefaultDynastySetup('NFL', 'offline' as never),
    }
    expect(analyzeCreateLeagueCompletion(s).map((i) => i.code)).not.toContain('draft_invalid')
  })

  it('tournament pool must match team tier', () => {
    const s = {
      ...baseValidRedraft(),
      leagueType: 'tournament' as const,
      teamCount: 32,
      tournamentPoolSize: 64,
    }
    expect(analyzeCreateLeagueCompletion(s).some((i) => i.code === 'tournament_pool_mismatch')).toBe(true)
  })

  it('Guilly defaults: team count option list non-empty', () => {
    const opts = getTeamCountOptions('NFL', 'guillotine', null)
    expect(opts.length).toBeGreaterThan(0)
    expect(getDefaultTeamCount('NFL', 'guillotine', null)).toBeGreaterThanOrEqual(4)
  })

  it('draft types differ by concept (survivor vs redraft)', () => {
    const redraft = getDraftTypeOptions('redraft', 'NFL').map((o) => o.id)
    const survivor = getDraftTypeOptions('survivor', 'NFL').map((o) => o.id)
    expect(redraft).toContain('snake')
    expect(survivor.some((id) => id !== 'auction')).toBe(true)
  })

  it('scoring presets filtered for NFL redraft include core IDs', () => {
    const opts = getScoringPresetOptionsForSelection({
      leagueType: 'redraft',
      sport: 'NFL',
      idpSelected: false,
    }).map((o) => o.id)
    expect(opts.some((id) => id.includes('ppr') || id.includes('half') || id.includes('standard'))).toBe(true)
  })

  it('concept default notes cover major formats', () => {
    expect(getConceptDefaultNotes('redraft').length).toBeGreaterThan(10)
    expect(getConceptDefaultNotes('dynasty')).toContain('Multi-year')
    expect(getConceptDefaultNotes('guillotine')).toContain('elimination')
  })
})

describe('payload normalization unchanged after form layer', () => {
  it('Quick legacy body still normalizes', () => {
    const n = normalizeLegacyManualCreateBody({
      name: 'X',
      sport: 'NFL',
      leagueType: 'redraft',
      scoring: 'PPR',
      leagueVariant: 'PPR',
      platform: 'manual',
      settings: {},
    })
    expect(n.leagueVariant).toBeUndefined()
  })

  it('finalizeCanonicalCreatePayload still defaults timezone', () => {
    const out = finalizeCanonicalCreatePayload({ concept: 'redraft', timezone: '' })
    expect(out.timezone).toBe('America/New_York')
  })

  /*
   * This is the LIVE gate on Survivor cast size. The shipped wizard's team-count control is a
   * free `<input type="number" min={2} max={32}>`, so nothing stops a manager typing 17; what
   * decides whether they can submit is analyzeCreateLeagueCompletion, which checks
   * getTeamCountOptions.
   *
   * That resolver reads the fetched options catalog when it has loaded and a hardcoded list
   * otherwise. The two disagreed, so before the fix a Survivor league at 17/18/19 teams was
   * rejected as "not a supported size" whenever /api/leagues/create-options had not resolved —
   * and 24 was ACCEPTED there, only for the server to clamp it to 20 on save.
   */
  it('Survivor: every offered cast size passes the live gate on BOTH catalog paths', () => {
    // Preseason: late in the NFL season the largest casts stop fitting and are not offered.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-09-01T12:00:00Z') })
    try { for (const withCatalog of [true, false]) {
      setClientLeagueCreateOptionsCatalog(withCatalog ? LEAGUE_CREATE_OPTIONS_CATALOG_V1 : null)
      const label = withCatalog ? 'catalog loaded' : 'pre-fetch fallback'

      // New leagues are offered 12–24 in the eight sizes that split into equal tribes (2026-10-20);
      // 17 and 19 stay valid for existing leagues only.
      for (const teamCount of SURVIVOR_CREATE_CAST_SIZES) {
        const issues = analyzeCreateLeagueCompletion({
          ...baseValidRedraft(),
          leagueType: 'survivor' as const,
          sport: 'NFL' as const,
          teamCount,
        })
        expect(
          issues.map((i) => i.code),
          `${label}: ${teamCount} teams`,
        ).not.toContain('team_count_invalid')
      }
    } } finally { vi.useRealTimers() }
    setClientLeagueCreateOptionsCatalog(null)
  })

  describe('Survivor: the wizard refuses a cast the remaining season cannot eliminate', () => {
    afterEach(() => vi.useRealTimers())
    const nbaSurvivor = (teamCount: number, draftDate: string) => ({
      ...baseValidRedraft(),
      leagueType: 'survivor' as const,
      sport: 'NBA' as const,
      scoringPresetId: 'nba_points',
      teamCount,
      survivorTribeCount: 4,
      draftDate,
      timezone: 'America/New_York',
    })
    const codes = (state: ReturnType<typeof nbaSurvivor>) => analyzeCreateLeagueCompletion(state).map((i) => i.code)

    it('24 managers fit from an opening-week or November draft (some weeks vote twice), but not from a March one', () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-18T12:00:00Z') })
      expect(codes(nbaSurvivor(24, '2026-10-19'))).not.toContain('survivor_season_too_short')
      // November leaves fewer periods than votes; two back-to-back councils in some weeks cover it.
      expect(codes(nbaSurvivor(24, '2026-11-15'))).not.toContain('survivor_season_too_short')
      expect(codes(nbaSurvivor(24, '2026-12-10'))).not.toContain('survivor_season_too_short')
      // A March draft is still refused. (The wizard plans with Exile's default week-10 return, which a
      // March start has already passed, so that is the message the commissioner sees first.)
      expect(codes(nbaSurvivor(24, '2027-03-01'))).toContain('survivor_season_too_short')
    })

    it('does not run for sports without a verified full-season calendar', () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-18T12:00:00Z') })
      expect(codes({ ...nbaSurvivor(24, '2026-11-15'), sport: 'MLB' as const })).not.toContain('survivor_season_too_short')
    })

    it('with the draft scheduled later it checks against today, as the server does', () => {
      // A cast that fits a draft today passes…
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-18T12:00:00Z') })
      expect(codes({ ...nbaSurvivor(24, '2026-11-15'), draftScheduleLater: true }).filter((c) => c.startsWith('survivor_'))).toEqual([])
      // …but with the season nearly over, no draft date can rescue it, and the wizard says so on
      // Basics instead of leaving the refusal to the Create button (2026-12-03).
      // 5 March: still the 2026-27 season (new NBA leagues move to 2027-28 from 8 March, see
      // lib/season-week/leagueCreationSeason.ts), with too few weeks left for any cast.
      vi.setSystemTime(new Date('2027-03-05T12:00:00Z'))
      const late = analyzeCreateLeagueCompletion({ ...nbaSurvivor(12, ''), draftScheduleLater: true })
      const issue = late.find((i) => i.code === 'survivor_cast_too_large')
      expect(issue?.message).toBe('There is not enough of the NBA season left to start a Survivor league.')
      expect(placeIssue(issue!, { ...nbaSurvivor(12, ''), draftScheduleLater: true } as never)).toMatchObject({ step: 'basics', field: 'teamCount' })
    })

    it("when next season's schedule is not on file, says so in plain words instead of 'not enough season'", () => {
      // NFL, 10 December 2026: new leagues join the 2027 season, whose schedule is not out yet.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T17:00:00Z') })
      const state = { ...nbaSurvivor(12, ''), sport: 'NFL' as const, scoringPresetId: 'ppr', draftScheduleLater: true }
      const issue = analyzeCreateLeagueCompletion(state).find((i) => i.code === 'survivor_cast_too_large')
      expect(issue?.message).toBe("We don't have the 2027 NFL schedule yet, so Survivor can't plan its weeks until we add it.")
    })

    it('a draft date that leaves too little season is fixed on the Draft step, with the last day that fits', () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-18T12:00:00Z') })
      const state = nbaSurvivor(24, '2027-03-01')
      const issue = analyzeCreateLeagueCompletion(state).find((i) => i.code === 'survivor_season_too_short')
      expect(issue?.message).toMatch(/^24 managers need more of the NBA season than a Mon, Mar 1 draft leaves\. Draft by \w{3}, \w{3} \d{1,2}, or pick a smaller cast\.$/)
      expect(placeIssue(issue!, state as never)).toMatchObject({ step: 'draft', field: 'draftDate' })
      // The day it names really is the last one: it fits, and the day after does not.
      const named = issue!.message.match(/Draft by \w{3}, (\w{3} \d{1,2})/)![1]
      const day = new Date(`${named}, 2026 12:00 UTC`).getTime() < Date.parse('2026-10-18') ? `${named}, 2027` : `${named}, 2026`
      const iso = new Date(`${day} 12:00 UTC`).toISOString().slice(0, 10)
      const next = new Date(Date.parse(`${iso}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
      expect(codes(nbaSurvivor(24, iso))).not.toContain('survivor_season_too_short')
      expect(codes(nbaSurvivor(24, next))).toContain('survivor_season_too_short')
    })

    it('a draft date already passed is caught on the Draft step, as the server refuses it', () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-18T12:00:00Z') })
      expect(codes(nbaSurvivor(12, '2026-10-01'))).toContain('survivor_draft_in_past')
    })

    it('NFL has a verified calendar now: a mid-November 24-player cast is refused, a 12-player one fits', () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-18T12:00:00Z') })
      const nfl = (teamCount: number) => ({ ...nbaSurvivor(teamCount, '2026-11-15'), sport: 'NFL' as const, scoringPresetId: 'fb_half_ppr' })
      // 24 no longer fits even a draft today, so the team-count options leave it out and say which
      // sizes do: ONE message on the team count, not a second Survivor one repeating it.
      const big = codes(nfl(24))
      expect(big).toContain('team_count_invalid')
      expect(big.filter((c) => c.startsWith('survivor_'))).toEqual([])
      expect(codes(nfl(12)).filter((c) => c.startsWith('survivor_'))).toEqual([])
    })
  })

  it('Survivor: a size the server would clamp is still rejected by the gate', () => {
    // Control — the gate is doing something, so the loop above is not vacuous. 14 sits outside
    // SURVIVOR_CAST_SIZE_OPTIONS (it has no equal 2/3/4 split), so it must not pass on either path.
    for (const withCatalog of [true, false]) {
      setClientLeagueCreateOptionsCatalog(withCatalog ? LEAGUE_CREATE_OPTIONS_CATALOG_V1 : null)
      const issues = analyzeCreateLeagueCompletion({
        ...baseValidRedraft(),
        leagueType: 'survivor' as const,
        sport: 'NFL' as const,
        teamCount: 14,
      })
      expect(issues.map((i) => i.code)).toContain('team_count_invalid')
    }
    setClientLeagueCreateOptionsCatalog(null)
  })
})
