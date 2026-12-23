/**
 * An imported guillotine league keeps no playoff field (owner, 2026-12-21).
 *
 * The host (Sleeper) reports the 6-team bracket every league there is born with, and the scheduled refresh
 * republishes `playoffSettings` from the host every ~30 minutes, so 61 imported Guilly leagues showed a
 * playoff field nobody plays. A database clear alone is undone by the next refresh; the merge clears it.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import {
  mergeCanonicalBundleIntoLeagueSettingsJson,
  republishCanonicalSettingsForRefresh,
} from '@/lib/league-import/ImportedLeagueCommitService'
import { clearPlayoffFieldForGuillotine, guillotinePlayoffColumnPatch } from '@/lib/league-import/guillotineNoPlayoffs'
import { readPlayoffFormat } from '@/lib/core-app/outlookFormat'

type Bundle = Parameters<typeof republishCanonicalSettingsForRefresh>[2]

const HOST_BRACKET = { playoffTeams: 6, playoffStartWeek: 15 }
const HOST_STRUCTURE = { playoff_team_count: 6, playoff_start_week: 15, total_rounds: 3 }

function bundle(concept: string, confident = true): Bundle {
  return {
    presetKey: 'preset',
    scoringPresetId: 'ppr',
    draftType: 'snake',
    inferredConcept: concept,
    leagueTypeConfident: confident,
    settingsSnapshot: {
      playoffSettings: { ...HOST_BRACKET },
      conceptRules: { concept },
      scoringSettings: { rulesDetail: [] },
    },
  } as unknown as Bundle
}

/** What the host's own fields look like on every refresh. */
const fresh = { playoff_team_count: 6, name: 'League' }

function bracketOf(settings: Record<string, unknown>) {
  const ps = settings.playoffSettings as Record<string, unknown>
  const st = settings.playoff_structure as Record<string, unknown> | undefined
  return { top: settings.playoff_team_count, teams: ps.playoffTeams, start: ps.playoffStartWeek, structure: st?.playoff_team_count }
}

describe('imported guillotine league: no playoff field', () => {
  it('a scheduled refresh clears the bracket the host reports', () => {
    const existing = { conceptRules: { concept: 'guillotine' }, playoffSettings: { ...HOST_BRACKET }, playoff_structure: { ...HOST_STRUCTURE } }
    const merged = republishCanonicalSettingsForRefresh(existing, fresh, bundle('guillotine'))
    expect(bracketOf(merged)).toEqual({ top: 0, teams: 0, start: null, structure: 0 })
    // The rest of the structure is the host's and stays.
    expect((merged.playoff_structure as Record<string, unknown>).total_rounds).toBe(3)
  })

  it('an already cleared league stays cleared on the next refresh', () => {
    const first = republishCanonicalSettingsForRefresh({ conceptRules: { concept: 'guillotine' } }, fresh, bundle('guillotine'))
    const second = republishCanonicalSettingsForRefresh(first, fresh, bundle('guillotine'))
    expect(bracketOf(second)).toEqual({ top: 0, teams: 0, start: null, structure: undefined })
  })

  it('a stored guillotine concept held over an unsure host guess still clears it', () => {
    const existing = { conceptRules: { concept: 'guillotine' }, playoffSettings: { ...HOST_BRACKET } }
    const merged = republishCanonicalSettingsForRefresh(existing, fresh, bundle('redraft', false))
    expect((merged.conceptRules as Record<string, unknown>).concept).toBe('guillotine')
    expect(bracketOf(merged).teams).toBe(0)
  })

  it('the first import clears it too', () => {
    const merged = mergeCanonicalBundleIntoLeagueSettingsJson({ ...fresh }, bundle('guillotine'))
    expect(bracketOf(merged)).toEqual({ top: 0, teams: 0, start: null, structure: undefined })
  })

  it('control: a redraft league keeps the bracket its host reports', () => {
    const existing = { conceptRules: { concept: 'redraft' }, playoff_structure: { ...HOST_STRUCTURE } }
    const refreshed = republishCanonicalSettingsForRefresh(existing, fresh, bundle('redraft'))
    expect(bracketOf(refreshed)).toEqual({ top: 6, teams: 6, start: 15, structure: 6 })
    const imported = mergeCanonicalBundleIntoLeagueSettingsJson({ ...fresh }, bundle('redraft'))
    expect(bracketOf(imported).teams).toBe(6)
  })

  it('the league row columns are emptied for a guillotine league and untouched for any other', () => {
    expect(guillotinePlayoffColumnPatch({ conceptRules: { concept: 'guillotine' } })).toEqual({ playoffTeams: 0, playoffStartWeek: null })
    expect(guillotinePlayoffColumnPatch({ conceptRules: { concept: 'redraft' } })).toEqual({})
    expect(guillotinePlayoffColumnPatch({})).toEqual({})
  })

  it("the host's own playoff_teams count is cleared where it was copied in, and not invented where it was not", () => {
    const withHostCount = republishCanonicalSettingsForRefresh({ conceptRules: { concept: 'guillotine' } }, { ...fresh, playoff_teams: 6 }, bundle('guillotine'))
    expect(withHostCount.playoff_teams).toBe(0)
    const without = republishCanonicalSettingsForRefresh({ conceptRules: { concept: 'guillotine' } }, fresh, bundle('guillotine'))
    expect('playoff_teams' in without).toBe(false)
    const redraft = republishCanonicalSettingsForRefresh({ conceptRules: { concept: 'redraft' } }, { ...fresh, playoff_teams: 6 }, bundle('redraft'))
    expect(redraft.playoff_teams).toBe(6)
  })

  it("the host's start week and a leftover redraft twin stop naming a playoff week", () => {
    const twin = { enabled: true, playoffTeams: 6, playoffStartWeek: 15, regularSeasonEndWeek: 14, championshipWeek: 17, tiebreakers: ['points_for'] }
    const existing = { conceptRules: { concept: 'guillotine' }, playoff_settings: twin }
    const merged = republishCanonicalSettingsForRefresh(existing, { ...fresh, playoff_start_week: 15 }, bundle('guillotine'))
    expect(merged.playoff_start_week).toBe(0)
    expect(merged.playoff_settings).toMatchObject({ enabled: false, playoffTeams: 0, playoffStartWeek: null, regularSeasonEndWeek: null, championshipWeek: null })
    // What the twin says about anything else is left alone.
    expect((merged.playoff_settings as Record<string, unknown>).tiebreakers).toEqual(['points_for'])
    // The standings reader then finds no regular-season cutoff anywhere in these settings.
    expect(readPlayoffFormat(merged, 12).regularSeasonEndWeek).toBeNull()
    // Control: the same settings on a redraft league still end the regular season in week 14.
    const redraft = republishCanonicalSettingsForRefresh({ conceptRules: { concept: 'redraft' }, playoff_settings: twin }, { ...fresh, playoff_start_week: 15 }, bundle('redraft'))
    expect(redraft.playoff_start_week).toBe(15)
    expect(readPlayoffFormat(redraft, 12).regularSeasonEndWeek).toBe(14)
  })

  it("a person's confirmed type outranks the stored concept, in both directions", () => {
    // The ESPN knockout league on production: confirmed guillotine, the import still says redraft.
    const confirmedGuillotine = {
      conceptRules: { concept: 'redraft' },
      leagueTypeConfirmation: { type: 'guillotine', confirmedAt: '2026-11-08T03:02:00.478Z' },
      playoff_structure: { ...HOST_STRUCTURE },
    }
    const merged = republishCanonicalSettingsForRefresh(confirmedGuillotine, fresh, bundle('redraft', false))
    expect(bracketOf(merged)).toEqual({ top: 0, teams: 0, start: null, structure: 0 })
    expect(guillotinePlayoffColumnPatch(merged)).toEqual({ playoffTeams: 0, playoffStartWeek: null })
    // The other way: a league the import calls guillotine that a person confirmed as redraft keeps its bracket.
    const confirmedRedraft = { conceptRules: { concept: 'guillotine' }, leagueTypeConfirmation: { type: 'redraft' }, playoffSettings: { ...HOST_BRACKET } }
    expect(clearPlayoffFieldForGuillotine(confirmedRedraft)).toBe(confirmedRedraft)
    expect(guillotinePlayoffColumnPatch(confirmedRedraft)).toEqual({})
  })

  it('a league confirmed as Survivor Guilly counts as guillotine: it chops weekly and has no playoffs', () => {
    // Production, 2026-12-23: the confirmed type `survivor_guillotine` was matched against `guillotine` by name,
    // skipped, and the host's 6-team bracket came back on the league's next refresh.
    const hybrid = {
      conceptRules: { concept: 'guillotine' },
      leagueTypeConfirmation: { type: 'survivor_guillotine', confirmedAt: '2026-09-27T20:17:59.702Z' },
      playoff_structure: { ...HOST_STRUCTURE },
    }
    const merged = republishCanonicalSettingsForRefresh(hybrid, fresh, bundle('guillotine'))
    expect(bracketOf(merged)).toEqual({ top: 0, teams: 0, start: null, structure: 0 })
    expect(guillotinePlayoffColumnPatch(merged)).toEqual({ playoffTeams: 0, playoffStartWeek: null })
    // A Pirate league stands for its commissioner's base answer, so one on a redraft base keeps its bracket
    // even where the import's stored concept says guillotine.
    const pirate = { conceptRules: { concept: 'guillotine' }, leagueTypeConfirmation: { type: 'pirate', baseFormat: 'redraft' }, playoffSettings: { ...HOST_BRACKET } }
    expect(clearPlayoffFieldForGuillotine(pirate)).toBe(pirate)
    expect(guillotinePlayoffColumnPatch(pirate)).toEqual({})
  })

  it('the helper leaves a league with no concept alone', () => {
    const settings = { playoffSettings: { ...HOST_BRACKET } }
    expect(clearPlayoffFieldForGuillotine(settings)).toBe(settings)
  })
})
