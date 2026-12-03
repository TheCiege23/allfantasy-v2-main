/**
 * The five commissioner "Chimmy helpers" switches (League Settings, Chimmy helpers), and the one
 * place that answers "is helper X on in this league".
 *
 *   chimmy  aiChimmyEnabled       the master switch. Off turns the four below off too.
 *   waiver  aiWaiverSuggestions   Chimmy's add/drop suggestions
 *   trade   aiTradeAnalysis       Chimmy's trade advice (NOT the plain grade on an offer)
 *   lineup  aiLineupHelp          Chimmy's start/sit and lineup advice
 *   draft   aiDraftRecs           Chimmy's draft suggestions (NOT autopick for an absent or
 *                                 Chimmy-run team, which lib/inactive-manager owns)
 *
 * DEFAULT IS ON. `aiChimmyEnabled` defaults to true in the schema, so `false` there is always a
 * choice. The other four columns are NOT NULL DEFAULT false, and until these switches were enforced
 * nothing read them, so a stored `false` on a league whose commissioner never touched the switch is
 * the column default, not a decision. Reading it as "off" would switch Chimmy off in every existing
 * league. So a `false` in one of those four counts only when the league's settings JSON records that
 * the commissioner chose it (`CHIMMY_HELPER_CHOICES_SETTINGS_KEY`, written by the settings patch).
 *
 * These switches cover what Chimmy offers a MANAGER inside the league. They never gate commissioner
 * tools or a Chimmy-run team, and Chimmy with no league attached is not affected.
 */
import { NextResponse } from 'next/server'

export type ChimmyHelper = 'chimmy' | 'waiver' | 'trade' | 'lineup' | 'draft'

export const CHIMMY_HELPER_COLUMNS = {
  chimmy: 'aiChimmyEnabled',
  waiver: 'aiWaiverSuggestions',
  trade: 'aiTradeAnalysis',
  lineup: 'aiLineupHelp',
  draft: 'aiDraftRecs',
} as const satisfies Record<ChimmyHelper, string>

export type ChimmyHelperColumn = (typeof CHIMMY_HELPER_COLUMNS)[ChimmyHelper]

/** The four columns whose stored `false` is only a decision once the commissioner has set them. */
export const CHIMMY_HELPER_OPT_OUT_COLUMNS: readonly ChimmyHelperColumn[] = [
  'aiWaiverSuggestions',
  'aiTradeAnalysis',
  'aiLineupHelp',
  'aiDraftRecs',
]

/** `League.settings` key: the helper columns the commissioner has explicitly set (string[]). */
export const CHIMMY_HELPER_CHOICES_SETTINGS_KEY = 'chimmyHelperChoices'

export const CHIMMY_HELPER_OFF_CODE = 'chimmy_helper_off'
export const CHIMMY_HELPER_OFF_MESSAGE = 'The commissioner turned this off for this league.'
export const CHIMMY_HELPER_OFF_MESSAGE_ES = 'El comisionado desactivó esto en esta liga.'

export type ChimmyHelperSwitchRow = {
  aiChimmyEnabled?: boolean | null
  aiWaiverSuggestions?: boolean | null
  aiTradeAnalysis?: boolean | null
  aiLineupHelp?: boolean | null
  aiDraftRecs?: boolean | null
  settings?: unknown
}

export type ChimmyHelperSwitches = Record<ChimmyHelper, boolean>

export const ALL_CHIMMY_HELPERS_ON: ChimmyHelperSwitches = {
  chimmy: true,
  waiver: true,
  trade: true,
  lineup: true,
  draft: true,
}

/** The helper columns this league's commissioner has explicitly set. */
export function readChimmyHelperChoices(settings: unknown): string[] {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return []
  const raw = (settings as Record<string, unknown>)[CHIMMY_HELPER_CHOICES_SETTINGS_KEY]
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : []
}

/** `settings` with the given helper columns recorded as chosen. Pure; returns a new object. */
export function withChimmyHelperChoices(
  settings: Record<string, unknown>,
  columns: readonly string[],
): Record<string, unknown> {
  const allowed = new Set<string>(CHIMMY_HELPER_OPT_OUT_COLUMNS)
  const merged = new Set(readChimmyHelperChoices(settings))
  for (const column of columns) if (allowed.has(column)) merged.add(column)
  return { ...settings, [CHIMMY_HELPER_CHOICES_SETTINGS_KEY]: [...merged].sort() }
}

/**
 * Each switch as the commissioner has it SET, the master not applied: what the settings screen
 * shows, so turning the master off and on again does not appear to reset the four under it.
 * A missing row or a null column is ON.
 */
export function readChimmyHelperSettings(row: ChimmyHelperSwitchRow | null | undefined): ChimmyHelperSwitches {
  if (!row) return { ...ALL_CHIMMY_HELPERS_ON }
  const chosen = new Set(readChimmyHelperChoices(row.settings))
  const own = (column: ChimmyHelperColumn): boolean => !(row[column] === false && chosen.has(column))
  return {
    chimmy: row.aiChimmyEnabled !== false,
    waiver: own('aiWaiverSuggestions'),
    trade: own('aiTradeAnalysis'),
    lineup: own('aiLineupHelp'),
    draft: own('aiDraftRecs'),
  }
}

/** What is ENFORCED for one league row: the master off turns the four under it off. */
export function resolveChimmyHelperSwitches(row: ChimmyHelperSwitchRow | null | undefined): ChimmyHelperSwitches {
  const set = readChimmyHelperSettings(row)
  if (set.chimmy) return set
  return { chimmy: false, waiver: false, trade: false, lineup: false, draft: false }
}

export function isChimmyHelperOn(row: ChimmyHelperSwitchRow | null | undefined, helper: ChimmyHelper): boolean {
  return resolveChimmyHelperSwitches(row)[helper]
}

/**
 * The switches for a league id. No id, no such league, or a read that fails all answer ON: a switch
 * can only ever turn a helper off by a commissioner's stored choice, never by a lookup problem.
 */
export async function getChimmyHelperSwitches(leagueId: string | null | undefined): Promise<ChimmyHelperSwitches> {
  const id = typeof leagueId === 'string' ? leagueId.trim() : ''
  if (!id) return { ...ALL_CHIMMY_HELPERS_ON }
  try {
    // Loaded here, not at the top: client screens import this file's constants and pure readers.
    const { prisma } = await import('@/lib/prisma')
    const row = await prisma.league.findUnique({
      where: { id },
      select: {
        aiChimmyEnabled: true,
        aiWaiverSuggestions: true,
        aiTradeAnalysis: true,
        aiLineupHelp: true,
        aiDraftRecs: true,
        settings: true,
      },
    })
    return resolveChimmyHelperSwitches(row)
  } catch {
    return { ...ALL_CHIMMY_HELPERS_ON }
  }
}

export async function isChimmyHelperOnForLeague(
  leagueId: string | null | undefined,
  helper: ChimmyHelper,
): Promise<boolean> {
  return (await getChimmyHelperSwitches(leagueId))[helper]
}

export function chimmyHelperOffBody(helper: ChimmyHelper) {
  return {
    error: CHIMMY_HELPER_OFF_MESSAGE,
    message: CHIMMY_HELPER_OFF_MESSAGE,
    userMessage: CHIMMY_HELPER_OFF_MESSAGE,
    messageEs: CHIMMY_HELPER_OFF_MESSAGE_ES,
    code: CHIMMY_HELPER_OFF_CODE,
    helper,
    // The Chimmy chat shows a refusal's `details.message` as Chimmy's reply, in the transcript.
    details: { message: CHIMMY_HELPER_OFF_MESSAGE },
  }
}

/**
 * The server gate. Returns a 403 to send when the commissioner has turned this helper off in this
 * league, or null to carry on. Call it after the caller is known to belong to the league, so the
 * answer never tells a stranger anything about a league they cannot see.
 */
export async function chimmyHelperOffResponse(
  leagueId: string | null | undefined,
  helper: ChimmyHelper,
): Promise<NextResponse | null> {
  if (await isChimmyHelperOnForLeague(leagueId, helper)) return null
  return NextResponse.json(chimmyHelperOffBody(helper), { status: 403 })
}

/**
 * Our League row for a league id that may be a PLATFORM id (a Sleeper league id), as this viewer
 * sees it: the copy the viewer owns or holds a claimed team in, newest season first. That query is
 * the membership proof the gate needs. Null when there is none (a league never imported here, or a
 * viewer with no copy of it), and then the caller stays ungated: the switches live on our League
 * row, and without one no commissioner here has chosen anything.
 */
export async function viewerLeagueIdForAnyLeagueId(
  anyLeagueId: string | null | undefined,
  viewerUserId: string | null | undefined,
): Promise<string | null> {
  const id = typeof anyLeagueId === 'string' ? anyLeagueId.trim() : ''
  const viewer = typeof viewerUserId === 'string' ? viewerUserId.trim() : ''
  if (!id || !viewer) return null
  try {
    const { prisma } = await import('@/lib/prisma')
    const row = await prisma.league.findFirst({
      where: {
        AND: [
          { OR: [{ id }, { platformLeagueId: id }] },
          { OR: [{ userId: viewer }, { teams: { some: { claimedByUserId: viewer } } }] },
        ],
      },
      orderBy: [{ season: 'desc' }, { updatedAt: 'desc' }],
      select: { id: true },
    })
    return row?.id ?? null
  } catch {
    return null
  }
}

/** The gate for a route keyed by a platform (Sleeper) league id. Ungated when the viewer has no copy here. */
export async function chimmyHelperOffResponseForAnyLeagueId(
  anyLeagueId: string | null | undefined,
  viewerUserId: string | null | undefined,
  helper: ChimmyHelper,
): Promise<NextResponse | null> {
  const leagueId = await viewerLeagueIdForAnyLeagueId(anyLeagueId, viewerUserId)
  if (!leagueId) return null
  return chimmyHelperOffResponse(leagueId, helper)
}

/** True when a failed response body is this gate's refusal (for clients choosing what to show). */
export function isChimmyHelperOffPayload(body: unknown): boolean {
  return Boolean(body && typeof body === 'object' && (body as { code?: unknown }).code === CHIMMY_HELPER_OFF_CODE)
}

/**
 * The one line a screen shows in place of a feature the commissioner turned off, or null when the body
 * is not this refusal. Spanish when the screen's language is Spanish.
 */
export function chimmyHelperOffLine(body: unknown, language?: string | null): string | null {
  if (!isChimmyHelperOffPayload(body)) return null
  if (String(language ?? '').toLowerCase().startsWith('es')) {
    const es = (body as { messageEs?: unknown }).messageEs
    return typeof es === 'string' && es.trim() ? es : CHIMMY_HELPER_OFF_MESSAGE_ES
  }
  return CHIMMY_HELPER_OFF_MESSAGE
}

/**
 * Which switch a Chimmy chat turn about a league answers to. The master always applies; a turn that
 * is plainly about trades, waivers, the lineup or the draft also answers to that helper's switch.
 * `insightType` is what the screen declared (the draft room sends `draft`); `intent` is the coarse
 * read of the message. A draft is only ever taken from `insightType`: the message read counts words
 * like "rank" and "picks" as draft talk, far too loose to refuse on.
 */
export function chimmyHelperForChatTurn(turn: { insightType?: string | null; intent?: string | null }): ChimmyHelper {
  const declared = String(turn.insightType ?? '').toLowerCase()
  if (declared === 'trade') return 'trade'
  if (declared === 'waiver') return 'waiver'
  if (declared === 'draft') return 'draft'
  const intent = String(turn.intent ?? '').toLowerCase()
  if (intent === 'trade') return 'trade'
  if (intent === 'waiver') return 'waiver'
  if (intent === 'roster') return 'lineup'
  return 'chimmy'
}
