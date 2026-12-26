/**
 * Who runs an imported league on its own platform (Sleeper, ESPN, …), read from the rows an import stores.
 *
 * Used ONLY for moving a league onto AllFantasy (lib/league/nativeSwitchAccess.ts and the screens that offer the move).
 * Everywhere else `League.userId`, whoever imported the league, still counts as its head commissioner
 * (lib/league/commissionerAccess.ts). Moving a league is different: it takes every manager's league off its platform, so
 * importing it is not enough when the platform says someone else runs it.
 *
 * WHAT COUNTS AS THE PLATFORM'S OWN WORD. A sync writes `isCommissioner` and `role: 'commissioner'` together, from the
 * same field. The import's "I'm the commissioner" checkbox (`applyAttestedCommissioner`) sets only the flag, on the
 * importer's own team. So a flag without the role is the viewer's word, and it does not outrank another team that the
 * platform flagged.
 *
 * Pure and client-safe: no prisma import.
 */

export type HostCommissionerTeam = {
  claimedByUserId?: string | null
  isCommissioner?: boolean | null
  role?: string | null
  ownerName?: string | null
  teamName?: string | null
}

export type HostCommissionerVerdict =
  /** The platform names this user, or nobody else is named and they already said they run it. */
  | { kind: 'commissioner' }
  /** The platform names someone else. `names` may be empty when the rows carry no usable name. */
  | { kind: 'someone_else'; names: string[] }
  /** The import stored no commissioner at all: Fleaflicker, most ESPN leagues, some Sleeper and Yahoo ones. */
  | { kind: 'unknown' }

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** They ticked "I'm the commissioner" when they imported this league. */
function saidSoAtImport(settings: unknown, userId: string): boolean {
  const attested = record(record(settings).commissionerAttestation)
  return attested.accepted === true && attested.appUserId === userId
}

export function judgeHostCommissioner(args: {
  teams: readonly HostCommissionerTeam[] | null | undefined
  settings: unknown
  userId: string | null | undefined
}): HostCommissionerVerdict {
  const { settings, userId } = args
  // A `viewer` seat grants nothing, the same as in commissionerAccess.ts.
  const flagged = (args.teams ?? []).filter((t) => t.isCommissioner === true && t.role !== 'viewer')
  const isMine = (t: HostCommissionerTeam) => Boolean(userId) && t.claimedByUserId === userId
  const mine = flagged.filter(isMine)
  if (mine.some((t) => t.role === 'commissioner')) return { kind: 'commissioner' }

  const others = flagged.filter((t) => !isMine(t))
  if (others.length > 0) {
    const names = others.map((t) => t.ownerName?.trim() || t.teamName?.trim() || '').filter(Boolean)
    return { kind: 'someone_else', names: [...new Set(names)] }
  }
  if (mine.length > 0 || (userId && saidSoAtImport(settings, userId))) return { kind: 'commissioner' }
  return { kind: 'unknown' }
}

/** Longer lists are cut: the sentence has to stay one sentence. */
const MAX_NAMES = 3

/**
 * "Only Marcus or Dana can switch this league to AllFantasy, because they run it on Sleeper."
 *
 * `translate` is the hub's `hubText` for a screen (its Spanish lives in lib/league-settings-hub/hubI18n.ts); an API
 * error leaves it out and gets English.
 */
export function onlyHostCommissionerText(
  who: { names: readonly string[]; platformLabel: string },
  translate: (text: string) => string = (text) => text,
): string {
  const names = who.names.slice(0, MAX_NAMES)
  if (names.length === 0) return translate(`Only the commissioner on ${who.platformLabel} can switch this league to AllFantasy.`)
  const last = names[names.length - 1]!
  const list = names.length === 1 ? last : `${names.slice(0, -1).join(', ')} ${translate('or')} ${last}`
  return translate(`Only ${list} can switch this league to AllFantasy, because they run it on ${who.platformLabel}.`)
}

/**
 * For a screen that offers the switch: who can do it instead of this viewer, or null when the viewer may. The same answer
 * the server gives (lib/league/nativeSwitchAccess.ts), read from the league the page already loaded.
 *
 * A co-commissioner never may, so with nobody named they get the sentence without a name.
 */
export function switchOnlyByFor(args: {
  teams: readonly HostCommissionerTeam[] | null | undefined
  settings: unknown
  userId: string | null | undefined
  isHeadCommissioner: boolean
  platformLabel: string | null
}): { names: string[]; platformLabel: string } | null {
  const platformLabel = args.platformLabel ?? 'its platform'
  const verdict = judgeHostCommissioner(args)
  if (verdict.kind === 'someone_else') return { names: verdict.names, platformLabel }
  return args.isHeadCommissioner ? null : { names: [], platformLabel }
}
