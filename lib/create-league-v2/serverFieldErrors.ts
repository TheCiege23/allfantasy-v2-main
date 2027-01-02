/**
 * Turns the create-league API's error paths into the keys the wizard renders beside each field,
 * and says which wizard step owns them.
 *
 * ⚠ WHY THIS EXISTS. The server names an error by its full request path
 * (`conceptSetup.totalCap`, `conceptSetup.draftDate`, `concept`), and the wizard reads its own
 * keys (`conceptSetup.totalCap`, `draftDate`, `leagueType`). The old parser kept only the text
 * before the first dot, so every `conceptSetup.*` error was filed under `conceptSetup` — a key no
 * field reads — and `concept` under `concept`, which the type picker does not read either. Those
 * errors never appeared beside their field; the only trace was the banner on Review.
 *
 * Each error is filed under its full path, under the wizard's name for it when that differs, and
 * under its first segment (the old key, kept so nothing that read it loses it).
 */

export type ServerFieldErrorStep = 'basics' | 'draft'

/** Server path -> the key the wizard renders for it, where the two differ. */
const WIZARD_KEY_FOR_PATH: Readonly<Record<string, string>> = {
  concept: 'leagueType',
  name: 'leagueName',
  scoringPresetId: 'scoringPreset',
  'conceptSetup.draftDate': 'draftDate',
  'conceptSetup.draftTime': 'draftTime',
  'conceptSetup.draftTimezone': 'timezone',
  'conceptSetup.tePremiumPoints': 'tePremium',
  'conceptSetup.lineupMode': 'scoringPreset',
  'conceptSetup.faabBudget': 'faabBudget',
  'conceptSetup.positionLimits': 'positionLimits',
}

/** The keys each step renders beside a field (components/create-league-v2/CreateLeagueWizard.tsx). */
const BASICS_KEYS: ReadonlySet<string> = new Set(['leagueType', 'leagueName', 'teamCount', 'faabBudget', 'positionLimits'])
const DRAFT_KEYS: ReadonlySet<string> = new Set([
  'scoringPreset',
  'tePremium',
  'conceptSetup.totalCap',
  'conceptSetup.auctionHoldback',
  'draftType',
  'keeper',
  'draftDate',
  'draftTime',
  'timezone',
])

/** Every key one server error is filed under, most specific first. */
export function fieldErrorKeysForPath(path: string): string[] {
  const trimmed = path.trim()
  if (!trimmed) return ['general']
  const first = trimmed.split('.')[0] || 'general'
  const keys = [trimmed, WIZARD_KEY_FOR_PATH[trimmed], first]
    .filter((key): key is string => typeof key === 'string' && key.length > 0)
    .map((key) => (key === 'request' || key === 'body' ? 'general' : key))
  return [...new Set(keys)]
}

/** Files each `{ path, message }` under all of its keys; the first message for a key wins. */
export function parseServerFieldErrors(raw: unknown): Partial<Record<string, string>> {
  const out: Partial<Record<string, string>> = {}
  if (!Array.isArray(raw)) return out
  for (const item of raw as { path?: unknown; message?: unknown }[]) {
    const message = typeof item?.message === 'string' ? item.message : ''
    if (!message) continue
    const keys = typeof item.path === 'string' && item.path.length > 0 ? fieldErrorKeysForPath(item.path) : ['general']
    for (const key of keys) if (!out[key]) out[key] = message
  }
  return out
}

/**
 * The wizard step that shows the first server error beside its field, or null when no step does
 * (the error then stays in Review's banner, which is where the manager already is).
 */
export function stepForServerFieldErrors(
  errors: Partial<Record<string, string>> | null | undefined,
): { step: ServerFieldErrorStep; message: string } | null {
  if (!errors) return null
  for (const [key, message] of Object.entries(errors)) {
    if (!message) continue
    if (BASICS_KEYS.has(key)) return { step: 'basics', message }
    if (DRAFT_KEYS.has(key)) return { step: 'draft', message }
  }
  return null
}
