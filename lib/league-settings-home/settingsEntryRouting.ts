/**
 * One place for every league setting (2026-10-18, part 2). On a NATIVE league every way into
 * league or commissioner settings — the old settings modal's panel ids, `?settingsPanel=` deep links
 * (draft room gear, notification `actionHref`s, Chimmy), the commissioner workspace buttons, the
 * setup checklist — resolves here to the League Settings page (`?view=settings`) or one of its
 * sub-pages, so a commissioner always lands in the same place.
 *
 * Pure: no React, no router. Imported leagues never consult it — their settings modal is unchanged.
 */

import type { SettingsSubPageId } from './buildLeagueSettingsHome'

/** Every sub-page id the League Settings page can open. */
export const SETTINGS_SUB_PAGE_IDS: readonly SettingsSubPageId[] = [
  'general',
  'format',
  'roster',
  'scoring',
  'draft',
  'waivers',
  'trades',
  'guillotine-first-chop',
  'guillotine-chop-rules',
  'guillotine-rules',
  'pirate-rules',
  'koth-rules',
  'idp-roster',
  // The league skin picker (2026-12-24). It sat at the bottom of General, where commissioners did not find it.
  'skin',
  'af-options',
  'playoffs',
  'members',
  'team-settings',
  'previous-leagues',
  'co-commissioners',
  'divisions',
  'ai',
  'commissioner-tools',
  // Missing until 2026-12-01, so `dues` fell through to the old alias and the Dues row opened Commissioner tools.
  'dues',
  'settings-lock',
  'score-adjustments',
  'survivor-tribes',
  // Zombie (2026-12-02): its rules on League Setup, its week-to-week tools on the Commissioner Hub.
  'zombie-rules',
  'zombie-tools',
  // A tournament league's rules belong to the tournament; its commissioner edits them from the Commissioner Hub (2026-12-02).
  'tournament-rules',
  /*
   * Your team (name, avatar) and the invite sheet (2026-12-02). They opened the old settings pop-up, which looked
   * like no other part of the Settings page; they open in their cards now (My Settings, Members), for every member.
   */
  'my-team',
  'invite',
  'survivor-rules',
  'delete-league',
]

/**
 * Old entry ids → where they land now. `null` = the settings list itself. Keys are lower-case; the
 * lookup lower-cases its input. Sub-page ids map to themselves (added below), so a new link can
 * name the sub-page directly: `?settingsPanel=commissioner-tools`.
 */
export const LEGACY_SETTINGS_PANEL_TO_SUB_PAGE: Readonly<Record<string, SettingsSubPageId | null>> = {
  // The list itself
  settings: null,
  'league-settings': null,
  hub: null,
  // LeagueSettingsModal GENERAL / COMMISH cards and the control-center tab ids
  'general-info': 'general',
  'commish-general': 'general',
  conceptrules: 'format',
  'concept-rules': 'format',
  'devy-command-center': 'format',
  rosters: 'roster',
  'draft-settings': 'draft',
  waiver: 'waivers',
  trade: 'trades',
  playoff: 'playoffs',
  'members-commish': 'members',
  managers: 'members',
  'division-settings': 'divisions',
  'ai-settings': 'ai',
  commissioner: 'commissioner-tools',
  permissions: 'commissioner-tools',
  'commish-controls': 'commissioner-tools',
  // Dues has its own sub-page (it was inside Commissioner tools).
  'league-dues': 'dues',
  'league-history-commish': 'commissioner-tools',
  tribes: 'survivor-tribes',
  // Survivor's own settings screen (2026-12-02): tribes, Tribal Council, idols, exile, swap & merge, side games.
  'survivor-settings': 'survivor-rules',
  idols: 'survivor-rules',
  'tribe-setup': 'survivor-tribes',
  'league-skin': 'skin',
  // The id the older settings window uses for the same page.
  idp_roster: 'idp-roster',
  ...Object.fromEntries(SETTINGS_SUB_PAGE_IDS.map((id) => [id, id])),
}

/**
 * Where an old settings entry lands on a native league.
 * - a sub-page id → open that sub-page of the League Settings page
 * - `null` → the League Settings list (no panel, or a panel that means "settings")
 * - `undefined` → NOT a league setting (notifications, draft results, AI
 *   feature cards, the IDP Chimmy panel…): keep opening the old modal panel for it.
 */
export function resolveLegacySettingsPanel(panel: string | null | undefined): SettingsSubPageId | null | undefined {
  // `<sub-page>:<view>` names a view inside the sub-page (settingsPanelView); the sub-page decides here.
  const key = String(panel ?? '').split(':', 1)[0]!.trim().toLowerCase()
  if (!key) return null
  return Object.prototype.hasOwnProperty.call(LEGACY_SETTINGS_PANEL_TO_SUB_PAGE, key)
    ? LEGACY_SETTINGS_PANEL_TO_SUB_PAGE[key]
    : undefined
}

/**
 * The view inside a sub-page that `<sub-page>:<view>` asks for — the Commissioner Hub's cards open
 * `commissioner-tools:edit-schedule` and the like (CommissionerControlPanel's views). Null for none.
 */
export function settingsPanelView(panel: string | null | undefined): string | null {
  const raw = String(panel ?? '')
  const at = raw.indexOf(':')
  const view = at >= 0 ? raw.slice(at + 1).trim().toLowerCase() : ''
  return view || null
}

/** `/league/:id?view=settings[&settingsPanel=<sub-page>]` — the canonical link for a native league. */
export function leagueSettingsHomeHref(leagueId: string, subPage?: SettingsSubPageId | null): string {
  const base = `/league/${encodeURIComponent(leagueId)}?view=settings`
  return subPage ? `${base}&settingsPanel=${encodeURIComponent(subPage)}` : base
}

/**
 * Query string for the `/league/:id/settings` redirect: always `view=settings`, and an old
 * `?settingsPanel=` / `?panel=` carried over so a bookmarked or notified link keeps its target.
 */
export function legacySettingsRouteQuery(search: Record<string, string | string[] | undefined>): string {
  const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || ''
  const panel = pick(search.settingsPanel) || pick(search.panel)
  const params = new URLSearchParams({ view: 'settings' })
  if (panel) params.set('settingsPanel', panel)
  return params.toString()
}
