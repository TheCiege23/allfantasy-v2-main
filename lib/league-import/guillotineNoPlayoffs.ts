/**
 * A guillotine league has no playoffs (owner, 2026-12-21): the last team standing wins.
 *
 * An imported league's settings are republished from the host every ~30 minutes, and the host has no
 * guillotine format: a Sleeper "guillotine" league is a redraft league whose commissioner chops by hand, so
 * it still reports the 6-team bracket every Sleeper league is born with. Copying that in gave all 61
 * imported Guilly leagues a playoff field nobody plays, and anything reading settings saw one. Clearing it
 * in the database alone does not hold: the next refresh writes it back. So the merge itself clears it,
 * to the same shape native creation writes (`createCanonicalLeagueInTransaction`).
 *
 * Keyed on the concept the merge settled on, which a person's confirmation or an unconfident refresh may
 * have held over the host's guess (`holdStoredConceptWhenUnconfident`).
 */
function asObject(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

export function clearPlayoffFieldForGuillotine(settings: Record<string, unknown>): Record<string, unknown> {
  if (asObject(settings.conceptRules)?.concept !== 'guillotine') return settings
  const next: Record<string, unknown> = { ...settings, playoff_team_count: 0 }
  // The host's own spelling of the same count, copied in beside ours on some leagues; the league page reads it first.
  if ('playoff_teams' in settings) next.playoff_teams = 0
  next.playoffSettings = {
    ...(asObject(settings.playoffSettings) ?? {}),
    playoffTeams: 0,
    playoff_team_count: 0,
    playoffStartWeek: null,
    playoff_start_week: null,
  }
  const structure = asObject(settings.playoff_structure)
  if (structure) next.playoff_structure = { ...structure, playoff_team_count: 0, playoff_start_week: null }
  return next
}

/**
 * The league row's own playoff columns, which the scheduled sync fills from the host on every run.
 * Empty for any other format, so spreading it changes nothing there.
 *
 * Teams is 0, not null: readers of this column fall back to a bracket when it is empty
 * (`league.playoffTeams ?? 6`), which is the field this exists to remove. There is no start week to give.
 */
export function guillotinePlayoffColumnPatch(settings: Record<string, unknown>): { playoffTeams?: 0; playoffStartWeek?: null } {
  if (asObject(settings.conceptRules)?.concept !== 'guillotine') return {}
  return { playoffTeams: 0, playoffStartWeek: null }
}
