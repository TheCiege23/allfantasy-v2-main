/**
 * Commissioner Hub — who is actually playing.
 *
 * One answer for the abandoned-teams check, the Active managers tile, the member
 * list and the engagement chart, so they cannot disagree with each other or with
 * the Commissioner Workspace check-up.
 *
 * 🛑 ON AN IMPORTED LEAGUE, `Roster.updatedAt` SAYS NOTHING ABOUT A MANAGER.
 * Measured on production 2026-09-16: the Sleeper sync rewrites every roster row on
 * each pass (all 12 rows of one league stamped within 130ms of each other), so by
 * that clock every manager is always "active" — while the Workspace check-up, which
 * reads real moves, had "2 managers inactive for 14 days" open on the same league.
 * The only rows that ever looked idle were LEFTOVER roster rows with no team behind
 * them (a previous owner's row the sync no longer touches), which the hub then
 * reported as "1 team with nobody running it — Unnamed team".
 *
 * So an imported league is judged by moves: trades, waiver claims and roster moves
 * per manager in the last 14 days, from `readManagerActivity` — the same read and
 * the same window (`MANAGER_INACTIVE_AFTER_DAYS`) the Workspace detector uses.
 * A league created in AllFantasy keeps the roster timestamp, because there it is
 * written by the managers' own actions.
 *
 * Client-safe: no Prisma. The loader reads the rows and passes them in.
 */

import type { SectionState } from '@/lib/core-app/leagueHome'
import type { EliminatedTeams } from '@/lib/guillotine/eliminatedTeams'
import { commissionerToolsMessages } from '@/lib/core-app/messages/commissionerTools'
import { messagesFor } from '@/lib/i18n/messages'

export type MemberStatus = 'active' | 'at_risk' | 'inactive' | 'unknown'

export type MemberActivityRow = {
  name: string
  status: MemberStatus
  /** "3 moves in 14 days", "last move 2d ago" — what the status was judged from. */
  detail: string
  lastActionAt: string | null
}

export type LeagueMemberActivity = SectionState<{
  rows: MemberActivityRow[]
  total: number
  active: number
  inactive: number
  /** How status was measured, stated on screen. */
  basis: string
}>

type ImportedActivityInput = {
  kind: 'imported'
  /** `readManagerActivity(leagueId, windowDays)` — current-window and prior-window move counts per manager. */
  managers: Array<{ managerName: string; currentCount: number; priorCount: number; lastActionAt?: Date | null }>
  /**
   * Every OWNED team's display name. `readManagerActivity` lists only managers with
   * at least one move in the last two windows, so the quietest managers — the ones
   * this check exists to find — are absent from it. Measured on production: a
   * 12-team league read "4 of 8 active". Teams missing from `managers` are added
   * with zero moves.
   */
  teams?: string[]
  /** `readActivityWindow(leagueId)` — the newest imported move and the all-time count. */
  lastActivityAt: Date | null
  eventCount: number
  inactivityExpected?: boolean
}

type NativeActivityInput = {
  kind: 'native'
  /** `getLeagueManagerHealth(leagueId).rows`, or null when that read failed. */
  rows: Array<{
    teamName: string | null
    managerName: string | null
    status: MemberStatus
    lastActionAt: string | null
  }> | null
}

const DAY_MS = 24 * 60 * 60 * 1000

/** The reader's sentences, from the catalog (lib/core-app/messages/commissionerTools.ts); default English. */
const copy = (language: string | undefined) => messagesFor(commissionerToolsMessages, language)

const ORDER: Record<MemberStatus, number> = { inactive: 0, at_risk: 1, unknown: 2, active: 3 }

function finish(rows: MemberActivityRow[], basis: string): LeagueMemberActivity {
  const sorted = [...rows].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.name.localeCompare(b.name))
  return {
    available: true,
    data: {
      rows: sorted,
      total: sorted.length,
      active: sorted.filter((r) => r.status === 'active').length,
      inactive: sorted.filter((r) => r.status === 'inactive').length,
      basis,
    },
  }
}

export function resolveMemberActivity(
  input: ImportedActivityInput | NativeActivityInput,
  now: Date,
  windowDays: number,
  /** The reader's language for the reasons, details and basis written here; default English. */
  language = 'en',
): LeagueMemberActivity {
  const m = copy(language)
  if (input.kind === 'imported') {
    if (!input.lastActivityAt || input.eventCount === 0) {
      return {
        available: false,
        reason: m.activityNoMoves,
      }
    }
    const ageDays = Math.floor((now.getTime() - input.lastActivityAt.getTime()) / DAY_MS)
    if (ageDays > windowDays) {
      /*
       * The Workspace detector's freshness gate, mirrored: with no move in the whole
       * window, every manager reads idle — a statement about the feed, not the people.
       */
      return {
        available: false,
        reason: m.activityFeedStale(ageDays),
      }
    }
    if (input.managers.length === 0) {
      return {
        available: false,
        reason: m.activityUnmatched,
      }
    }
    const listed = new Set(input.managers.map((mgr) => mgr.managerName))
    const silent = (input.teams ?? [])
      .filter((name) => !listed.has(name))
      .map((managerName) => ({ managerName, currentCount: 0, priorCount: 0, lastActionAt: null }))
    return finish(
      [...input.managers, ...silent].map((mgr) => ({
        name: mgr.managerName,
        status: mgr.currentCount > 0 ? 'active' : input.inactivityExpected === false ? 'unknown' : 'inactive',
        lastActionAt: mgr.lastActionAt?.toISOString() ?? null,
        detail: mgr.lastActionAt
          ? m.activityLastMoveAgo(Math.max(0, Math.floor((now.getTime() - mgr.lastActionAt.getTime()) / DAY_MS)))
          : m.activityNoQualifyingMove,
      })),
      m.activityBasisMoves(windowDays),
    )
  }

  if (!input.rows) {
    return {
      available: false,
      reason: m.activityManagersUnreadable,
    }
  }
  /*
   * A roster row with no team behind it is not a team. Counting it would name an
   * "Unnamed team" as abandoned.
   */
  const matched = input.rows.filter((r) => r.teamName || r.managerName)
  if (matched.length === 0) {
    return {
      available: false,
      reason: m.activityNoRosters,
    }
  }
  return finish(
    matched.map((r) => {
      const days = r.lastActionAt ? Math.floor((now.getTime() - Date.parse(r.lastActionAt)) / DAY_MS) : null
      return {
        name: (r.teamName || r.managerName) as string,
        status: r.status,
        lastActionAt: r.lastActionAt,
        detail:
          days == null
            ? m.activityNoneOnFile
            : days <= 0
              ? m.activityToday
              : days === 1
                ? m.activityYesterday
                : m.activityLastMoveAgo(days),
      }
    }),
    m.activityBasisRoster,
  )
}

// ── One judgement for every surface ─────────────────────────────────────────

/**
 * What `readMemberActivityInputs` (./memberActivityReads.ts) read for one league. Each read may
 * have failed (null); the judgement then says activity couldn't be read, never "nobody".
 */
export type MemberActivityReads =
  | { native: true; rows: NativeActivityInput['rows'] }
  | {
      native: false
      managers: ImportedActivityInput['managers'] | null
      window: { lastActivityAt: Date | null; eventCount: number } | null
      /**
       * Team and owner names of the teams a chopped league has eliminated (lib/guillotine/eliminatedTeams.ts).
       * A chopped manager can make no move, so without this every one of them read as inactive.
       */
      eliminatedNames?: readonly string[]
      eliminated?: EliminatedTeams | null
      inactivityExpected?: boolean
      windowDays?: number
    }

/**
 * Who is active, from the reads above — the answer the Commissioner Hub and the league
 * Overview's commissioner card BOTH show, so the card and the hub it links to cannot disagree.
 */
export function memberActivityFromReads(
  reads: MemberActivityReads,
  teams: TeamIdentityRow[],
  now: Date,
  windowDays: number,
  language = 'en',
): LeagueMemberActivity {
  if (reads.native) return resolveMemberActivity({ kind: 'native', rows: reads.rows }, now, windowDays, language)
  if (!reads.managers || !reads.window) {
    return {
      available: false,
      reason: copy(language).activityLeagueUnreadable,
    }
  }
  // A chopped team is out of the league, not inactive: it leaves both the move list and the silent list.
  const out = new Set(reads.eliminatedNames ?? [])
  return resolveMemberActivity(
    {
      kind: 'imported',
      managers: reads.managers.filter((row) => !out.has(row.managerName) && !reads.eliminated?.names.has(row.managerName)),
      teams: ownedTeamNames(teams.filter((team) => team.id && reads.eliminated?.teamIds
        ? !reads.eliminated.teamIds.has(team.id)
        : !reads.eliminated?.names.has(realTeamName(team) ?? ''))).filter((name) => !out.has(name)),
      inactivityExpected: reads.inactivityExpected,
      lastActivityAt: reads.window.lastActivityAt,
      eventCount: reads.window.eventCount,
    },
    now,
    reads.windowDays ?? windowDays,
    language,
  )
}

/**
 * How many of an imported league's managers are active, for its health score. Null when the reads cannot say; the
 * score then leaves that part out. One function so the Core hub and the league page score a league the same (2026-12-25).
 */
export function importedActivityCounts(
  reads: MemberActivityReads,
  teams: TeamIdentityRow[],
  now: Date,
  windowDays: number,
  language = 'en',
): { active: number; inactive: number } | null {
  const activity = memberActivityFromReads(reads, teams, now, windowDays, language)
  return activity.available ? { active: activity.data.active, inactive: activity.data.inactive } : null
}

/** Past this, an imported league's rows are the sync's picture, not the managers'. */
export const ACTIVITY_STALE_AFTER_MS = 2 * DAY_MS

/**
 * Why activity is not judged on an imported league whose sync has stopped, or null when it may be.
 *
 * ⚠ TWO DAYS WITHOUT A SYNC AND EVERY MANAGER LOOKS IDLE. Measured on a test league 14 days
 * unsynced: "12 teams with nobody running them". A league never synced (`lastSyncedAt` null) is
 * not called stale here; the hub reports that state on its own.
 */
export function staleActivityReason(input: {
  native: boolean
  lastSyncedAt: Date | null
  now: Date
  /** The reader's language; default English. */
  language?: string
}): string | null {
  if (input.native || !input.lastSyncedAt) return null
  const ageMs = input.now.getTime() - input.lastSyncedAt.getTime()
  if (ageMs <= ACTIVITY_STALE_AFTER_MS) return null
  const days = Math.floor(ageMs / DAY_MS)
  return copy(input.language).activityStaleSync(days)
}

// ── Team identity helpers ────────────────────────────────────────────────────

type TeamIdentityRow = {
  id?: string
  teamName?: string | null
  ownerName?: string | null
  platformUserId?: string | null
  claimedByUserId?: string | null
  isOrphan?: boolean | null
  /** The platform's roster id. On Sleeper it is the roster slot, 1..N. */
  externalId?: string | null
}

/** The last-resort name, exported so a list of names can count these instead of repeating them. */
export function unnamedTeamLabel(language = 'en'): string {
  return copy(language).activityUnnamedTeam
}

/**
 * The name a team is shown by. Importers write the literal "Unknown" for a missing name; that is no name.
 *
 * ⚠ ON PRODUCTION EVERY "Unknown" TEAM IS AN OPEN SLOT, AND ITS OWNER NAME IS "Unknown" TOO
 * (measured 2026-10-06: 379 rows in 49 leagues, all orphaned, none with a platform user). So the
 * owner fallback never rescues them, and a league with four open slots used to list one name four
 * times. Each still has its roster slot, so it is named by that — "Team 3", the same words the
 * schedule check already uses for a team it cannot find. Only a short number is a slot; a long
 * platform id (Yahoo's "414.l.123.t.4") would read as noise, so that falls through to the label.
 */
export function teamDisplayName(t: TeamIdentityRow, language = 'en'): string {
  const slot = t.externalId?.trim()
  const bySlot = slot && /^\d{1,3}$/.test(slot) ? copy(language).activityTeamSlot(slot) : null
  return realTeamName(t) ?? bySlot ?? unnamedTeamLabel(language)
}

/**
 * The team's own name, or its owner's — null when it has neither, which is what an importer's
 * "Unknown" means. For a caller that must tell a real name from a stand-in (the drama engine
 * renames an old headline only once both sides have one).
 */
export function realTeamName(t: Pick<TeamIdentityRow, 'teamName' | 'ownerName'>): string | null {
  const clean = (v: string | null | undefined) => {
    const s = v?.trim()
    return s && s.toLowerCase() !== 'unknown' ? s : null
  }
  return clean(t.teamName) ?? clean(t.ownerName)
}

/**
 * Teams that genuinely have nobody.
 *
 * ⚠ `LeagueTeam.isOrphan` ALONE IS NOT THAT. The column carries several meanings
 * across importers, and on production a team flagged orphan was claimed by the
 * league's own owner and linked to a platform user. A team counts only when it is
 * flagged AND unclaimed AND has no platform user behind it.
 */
export function isUnownedTeam(t: TeamIdentityRow): boolean {
  return t.isOrphan === true && !t.claimedByUserId && !t.platformUserId
}

/** One entry per unowned team — two teams both named "Unknown" are two teams. */
export function unownedTeamNames(teams: TeamIdentityRow[], language = 'en'): string[] {
  // A lambda, not `.map(teamDisplayName)`: map's index would land in the language parameter.
  return teams.filter(isUnownedTeam).map((t) => teamDisplayName(t, language))
}

/**
 * Names of the teams someone owns — the `teams` input above.
 *
 * ⚠ SPELLED EXACTLY AS `readManagerActivity` SPELLS THEM (`teamName`, else
 * `ownerName`, trimmed), because a team is matched to its move count by name; any
 * other spelling lists the same manager twice. Deduped for the same reason.
 */
export function ownedTeamNames(teams: TeamIdentityRow[]): string[] {
  const names = teams
    .filter((t) => !isUnownedTeam(t))
    .map((t) => t.teamName?.trim() || t.ownerName?.trim() || '')
    .filter(Boolean)
  return [...new Set(names)]
}

/**
 * Who has gone quiet, by name — the people a commissioner can message.
 *
 * ⚠ ON A LEAGUE ALLFANTASY RUNS, AN UNCLAIMED TEAM IS AN EMPTY SEAT, NOT A QUIET
 * MANAGER. Its roster clock never moves because nobody holds it, so the activity rows
 * list "Open Team 10" as inactive (measured on a pre-draft native league: 12 of 12
 * "quiet", 11 of them seats). Seats are the invite prompt's job. On an import a seat is
 * a team with no owner at all (`isUnownedTeam`); a team nobody has claimed on
 * AllFantasy still has a real platform manager. The viewer's own team is left out too:
 * nobody needs telling to message themselves.
 */
export function quietManagerNames(
  rows: Array<{ name: string; status: MemberStatus }>,
  teams: TeamIdentityRow[],
  native: boolean,
  viewerId: string | null = null,
): string[] {
  const seats = new Set(
    teams
      .filter(
        (t) => (native ? !t.claimedByUserId : isUnownedTeam(t)) || (viewerId != null && t.claimedByUserId === viewerId),
      )
      .flatMap((t) => [t.teamName?.trim(), t.ownerName?.trim()])
      .filter((n): n is string => Boolean(n)),
  )
  return rows.filter((r) => r.status === 'inactive' && !seats.has(r.name)).map((r) => r.name)
}
