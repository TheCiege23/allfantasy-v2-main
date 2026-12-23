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
 *
 * 🛑 A PERSON'S CONFIRMED TYPE IS READ FIRST (2026-12-22). `conceptRules.concept` is the importer's reading,
 * and confirming a league's type does not rewrite it: on production 54 leagues carry a confirmed type that
 * differs from it, among them an 18-team ESPN knockout league confirmed as guillotine whose stored concept
 * still says `redraft`. Reading the concept alone skipped that league, and would have cleared the bracket of
 * a league somebody confirmed as redraft.
 *
 * 🛑 AND IT IS READ AS ITS BASE FORMAT, NOT BY NAME (2026-12-23). Survivor Guilly (`survivor_guillotine`) is one
 * format on the guillotine chassis: it chops every week and has no playoffs. Matching the confirmed type against
 * `guillotine` by name skipped it, so the one production league confirmed as Survivor Guilly got its host's 6-team
 * bracket back on its first refresh after the rule above reached the worker. `readConfirmedLeagueColumn` gives the
 * base format a confirmation stands for: Survivor Guilly is guillotine, Pirate is the commissioner's own answer.
 */
import { readConfirmedLeagueColumn } from '@/lib/league/leagueConceptOptions'

function asObject(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

/** The base format of the confirmed type when a person gave one, else the concept the import settled on. */
function isGuillotine(settings: Record<string, unknown>): boolean {
  return (readConfirmedLeagueColumn(settings) ?? asObject(settings.conceptRules)?.concept) === 'guillotine'
}

export function clearPlayoffFieldForGuillotine(settings: Record<string, unknown>): Record<string, unknown> {
  if (!isGuillotine(settings)) return settings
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
  // The host's own start-week keys. 0 is the host's "unset" (most Sleeper leagues store it) and the standings
  // reader skips it; a real week there made the standings stop counting at the week before it.
  for (const key of ['playoff_start_week', 'playoff_week_start']) {
    if (key in settings) next[key] = 0
  }
  // A twin of the redraft defaults (`playoff_settings`, written beside `playoffSettings`), left on a league that
  // was typed redraft before it was typed guillotine. Nothing writes it for a guillotine league; it says
  // "enabled" with a field and a last regular-season week, and the standings reader falls back to it.
  const twin = asObject(settings.playoff_settings)
  if (twin) {
    next.playoff_settings = {
      ...twin,
      enabled: false,
      playoffTeams: 0,
      playoff_team_count: 0,
      playoffStartWeek: null,
      playoff_start_week: null,
      regularSeasonEndWeek: null,
      championshipWeek: null,
    }
  }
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
  if (!isGuillotine(settings)) return {}
  return { playoffTeams: 0, playoffStartWeek: null }
}
