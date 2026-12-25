import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { importedPlatformLabel, isNativePlatform } from '@/lib/dashboard/platform-label'
import { canMoveToAllFantasy } from '@/lib/league/platformMovePolicy'
import { judgeHostCommissioner, onlyHostCommissionerText, type HostCommissionerTeam } from '@/lib/league/hostCommissioner'
import { readSwitchingState } from '@/lib/league/switching/switchingLeague'

/**
 * May this head commissioner move this imported league onto AllFantasy, or undo that?
 *
 * 🛑 A SECOND CHECK, NOT A REPLACEMENT. Every caller first asks the one commissioner rule for 'head'
 * (lib/league/commissionerAccess.ts). That rule counts whoever imported the league as its head commissioner, which is
 * right for running their own copy here and wrong for taking the whole league off its platform: a regular member who
 * imported a friend's Sleeper league could have switched it. So this asks who the platform says runs it. Keep it to the
 * paths below; what an importer can do anywhere else is unchanged.
 *
 * EVERY PATH THAT RUNS AN IMPORTED LEAGUE ON ALLFANTASY:
 *   'switch'  the in-place switch and its readiness check, the imported Zombie takeover, "Make it official"
 *   'finish'  "Everyone's here", which ends the move "Make it official" started
 *   'undo'    undoing an in-place switch
 *
 * NO COMMISSIONER STORED (Fleaflicker, most ESPN, some Sleeper and Yahoo leagues) is 'confirm', not a refusal: refusing
 * would lock out every real ESPN commissioner. They must say they run the league, and that is recorded.
 */
export type NativeSwitchAction = 'switch' | 'finish' | 'undo'

export type NativeSwitchAccess =
  | { kind: 'allowed' }
  | { kind: 'confirm'; platformLabel: string }
  | { kind: 'refused'; names: string[]; platformLabel: string; error: string }

export const NOT_HOST_COMMISSIONER_CODE = 'not_host_commissioner'
export const CONFIRM_COMMISSIONER_CODE = 'confirm_commissioner'

const ALLOWED: NativeSwitchAccess = { kind: 'allowed' }
const TEAM_SELECT = { claimedByUserId: true, isCommissioner: true, role: true, ownerName: true, teamName: true } as const

const labelOf = (platform: string | null | undefined) => importedPlatformLabel(platform) ?? 'its platform'

export async function readNativeSwitchAccess(leagueId: string, userId: string, action: NativeSwitchAction): Promise<NativeSwitchAccess> {
  if (action === 'undo') return readUndoAccess(leagueId, userId)

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { platform: true, settings: true, teams: { select: TEAM_SELECT } },
  })
  // A native league is already here: nothing to move, and its own rules stand.
  if (!league || isNativePlatform(league.platform)) return ALLOWED
  // Nobody may move this platform's leagues, and each path already says so in better words.
  if (!canMoveToAllFantasy(league.platform)) return ALLOWED
  // The league already moved mid-season on this person's say-so. Ending that only finishes it.
  if (action === 'finish' && readSwitchingState(league.settings)?.official?.byUserId === userId) return ALLOWED

  const platformLabel = labelOf(league.platform)
  const verdict = judgeHostCommissioner({ teams: league.teams, settings: league.settings, userId })
  if (verdict.kind === 'commissioner') return ALLOWED
  // 'finish' needs no fresh confirmation: the league is already official here, and nobody else is named.
  if (verdict.kind === 'unknown') return action === 'finish' ? ALLOWED : { kind: 'confirm', platformLabel }
  return { kind: 'refused', names: verdict.names, platformLabel, error: onlyHostCommissionerText({ names: verdict.names, platformLabel }) }
}

/**
 * Undo is judged by the league as it stood when it switched, which the switch snapshotted: afterwards the team rows are
 * AllFantasy's own and can be handed to anyone. When the snapshot names no commissioner, only the person who switched
 * the league may undo it; they already confirmed they run it.
 */
async function readUndoAccess(leagueId: string, userId: string): Promise<NativeSwitchAccess> {
  const conversion = await prisma.leagueNativeConversion.findUnique({
    where: { leagueId },
    select: { status: true, convertedByUserId: true, fromPlatform: true, snapshot: true },
  })
  // Nothing to undo: the undo itself answers that, for a native league that never switched too.
  if (!conversion || conversion.status !== 'applied') return ALLOWED

  const snapshot = conversion.snapshot as { league?: { settings?: unknown }; teams?: HostCommissionerTeam[] } | null
  const teams = Array.isArray(snapshot?.teams) ? snapshot.teams : []
  // Snapshots written before step 6 hold no claims or flags, so they cannot say whose team was the commissioner's.
  const complete = teams.every((t) => t.claimedByUserId !== undefined && typeof t.isCommissioner === 'boolean')
  const verdict = judgeHostCommissioner({ teams: complete ? teams : [], settings: snapshot?.league?.settings, userId })
  const platformLabel = labelOf(conversion.fromPlatform)
  if (verdict.kind === 'commissioner') return ALLOWED
  if (verdict.kind === 'someone_else') {
    return { kind: 'refused', names: verdict.names, platformLabel, error: `Only the commissioner who ran this league on ${platformLabel} can undo the switch.` }
  }
  return conversion.convertedByUserId === userId
    ? ALLOWED
    : { kind: 'refused', names: [], platformLabel, error: 'Only the person who switched this league to AllFantasy can undo it.' }
}

/** For a route: null to go ahead, or the refusal to return as-is. `confirmed` is the caller's "I run this league". */
export function nativeSwitchRefusal(access: NativeSwitchAccess, opts: { confirmed?: boolean } = {}): NextResponse | null {
  if (access.kind === 'allowed') return null
  if (access.kind === 'refused') {
    return NextResponse.json(
      { error: access.error, code: NOT_HOST_COMMISSIONER_CODE, names: access.names, platformLabel: access.platformLabel },
      { status: 403 },
    )
  }
  if (opts.confirmed === true) return null
  return NextResponse.json(
    { error: `Confirm that you're the commissioner of this league on ${access.platformLabel} first.`, code: CONFIRM_COMMISSIONER_CODE, platformLabel: access.platformLabel },
    { status: 409 },
  )
}

/**
 * Keep what they said, beside the move it allowed. An audit entry, not `settings.commissionerAttestation`: the League
 * Hub reads that key to decide what an importer may do, which this must not change.
 *
 * Call it after the move succeeded. It never throws: the move is done, and the conversion row or the official stamp
 * already names who made it.
 */
export async function recordConfirmedCommissioner(leagueId: string, userId: string, access: NativeSwitchAccess): Promise<void> {
  if (access.kind !== 'confirm') return
  try {
    await prisma.auditFeedEntry.create({
      data: {
        eventId: randomUUID(), leagueId, type: 'league.switch_commissioner_confirmed', actorType: 'user', actorId: userId, occurredAt: new Date(),
        summary: `The person who moved this league to AllFantasy confirmed they are its commissioner on ${access.platformLabel}.`,
      },
    })
  } catch (error) {
    console.warn('[native-switch] commissioner confirmation not recorded', JSON.stringify({ leagueId, error: error instanceof Error ? error.message : String(error) }))
  }
}
