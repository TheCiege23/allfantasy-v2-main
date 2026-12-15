/**
 * Who holds each seat in a league — the ONE writer for putting a person into a team or taking
 * them out, and the one count of how many seats people hold.
 *
 * 🛑 A seat is recorded in five places, and every surface reads a different one:
 *   - `Roster.platformUserId`         the draft room's pick authority (`live-draft-engine/auth.ts`)
 *   - `LeagueTeam.claimedByUserId`    the redraft routes' member check (`league/league-access.ts`)
 *   - `RedraftLeagueMember`           membership and team number
 *   - `LeagueEntrySlot.status`        open / filled seats
 *   - `RedraftRoster.ownerId`         season ownership once the draft has run
 *
 * Before this module each join path wrote its own subset: a draft-room claim or a commissioner
 * assignment set only the roster (so the manager could draft but got 403 on their own roster
 * afterwards), an invite-link claim set only the team (so the manager could never pick), and a
 * seat taken after the draft never reached `RedraftRoster.ownerId`, which the owner-repair logic
 * then refused to fix. Every path now goes through `assignLeagueSeat`.
 */
import { extraTeamOwnerKey, isRosterManagedBy, managedRosterWhere } from '@/lib/league/rosterManager'
import { multiTeamManagersSupported, readAllowMultiTeamManagers } from '@/lib/league/multiTeamManagers'
import { canAccessReservedSurvivorLeague, SURVIVOR_RESERVED_RELEASE_MESSAGE } from '@/lib/survivor/reservedRelease'
import type { Prisma } from '@prisma/client'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { isOrphanPlatformUserId, isSeatPlaceholderUserId } from '@/lib/orphan-ai-manager/orphan-platform-ids'
import { AF_MANAGED_LINEUPS_KEY } from '@/lib/inactive-manager/inactiveManagerMode'
import { FORMER_MANAGER_RELEASE_ACTION } from '@/lib/inactive-manager/formerManagerProfile'
import { CURRENT_DRAFT_SESSION_ORDER } from '@/lib/draft-room/currentDraftSession'

/** Drafts whose seat labels follow a claim or a release: not yet started, under way, or paused. */
const SEAT_LABEL_DRAFT_STATUSES = ['pre_draft', 'in_progress', 'paused']

type Db = Prisma.TransactionClient

/**
 * Seats held by real people: rosters whose owner id is an `AppUser`.
 *
 * ⚠ Do not count "rosters that are not `orphan-*`". A native league is created with one roster
 * per seat, the open ones owned by `open-slot-<leagueId>-<n>`, so that count reads every native
 * league as full from the moment it exists — every invite code answered "League is full". The
 * join route already counted this way; the invite previews did not.
 */
export async function countSeatsHeldByPeople(db: Db, leagueId: string): Promise<number> {
  const rosters = await db.roster.findMany({ where: { leagueId }, select: { platformUserId: true } })
  const ids = [...new Set(rosters.map((r) => r.platformUserId).filter(Boolean))]
  if (ids.length === 0) return 0
  const people = await db.appUser.findMany({ where: { id: { in: ids } }, select: { id: true } })
  const personIds = new Set(people.map((p) => p.id))
  return rosters.filter((r) => personIds.has(r.platformUserId)).length
}

/**
 * The same count for many leagues in two queries, for lists (league discovery) where one
 * query per league would be one query per card. Same rule as above — a seat counts when its
 * roster's owner id is an `AppUser` — and the tests pin both against the same fixture.
 * A league with no people-held seats maps to 0.
 */
export async function countSeatsHeldByPeopleByLeague(
  db: Db,
  leagueIds: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>(leagueIds.map((id) => [id, 0]))
  if (leagueIds.length === 0) return out
  const rosters = await db.roster.findMany({
    where: { leagueId: { in: leagueIds } },
    select: { leagueId: true, platformUserId: true },
  })
  const ids = [...new Set(rosters.map((r) => r.platformUserId).filter(Boolean))]
  if (ids.length === 0) return out
  const people = await db.appUser.findMany({ where: { id: { in: ids } }, select: { id: true } })
  const personIds = new Set(people.map((p) => p.id))
  for (const r of rosters) {
    if (personIds.has(r.platformUserId)) out.set(r.leagueId, (out.get(r.leagueId) ?? 0) + 1)
  }
  return out
}

type AssignLeagueSeatResult =
  | { ok: true; rosterId: string; teamNumber: number | null; alreadyHeld: boolean }
  | {
      ok: false
      code: 'ROSTER_NOT_FOUND' | 'USER_NOT_FOUND' | 'ROSTER_TAKEN' | 'ALREADY_HOLDS_ROSTER' | 'SURVIVOR_INVITE_ONLY'
      message: string
    }

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** Keys a season roster may carry for a seat, from the roster's and team's owners before a change. */
function seatOwnerKeys(rosterId: string, ...owners: Array<string | null | undefined>): string[] {
  const keys = new Set<string>([`roster:${rosterId}`])
  for (const owner of owners) {
    const trimmed = String(owner ?? '').trim()
    if (trimmed) keys.add(trimmed)
  }
  return [...keys]
}

/**
 * Move every season roster for this seat from its previous owner keys to `ownerId`. Skips a season
 * where `ownerId` already owns a season roster — `(seasonId, ownerId)` is unique, and a violation
 * inside a Postgres transaction aborts it, which a `.catch` cannot undo.
 *
 * 🛑 A FINISHED SEASON KEEPS THE NAMES IT WAS PLAYED UNDER. The owner id moves on every season, because it is
 * how a team is matched from one season to the next (the dynasty roster carry, the rookie order's standings).
 * But the names used to move too, so last year's matchups and bracket (nativeSeasonHistory.ts reads them from
 * these rows) showed the new manager — or "Open team" after a release — instead of whoever played them
 * (dynasty walkthrough, 2026-12-01). A completed season's `ownerName` / `teamName` are left alone.
 */
async function moveSeasonOwnership(
  tx: Db,
  args: { leagueId: string; fromKeys: string[]; ownerId: string; managerUserId?: string | null; ownerName: string; teamName?: string | null },
): Promise<void> {
  const from = args.fromKeys.filter((k) => k !== args.ownerId)
  if (from.length === 0) return
  const seats = await tx.redraftRoster.findMany({
    where: { leagueId: args.leagueId, ownerId: { in: from } },
    select: { id: true, seasonId: true, season: { select: { status: true } } },
  })
  if (seats.length === 0) return
  const taken = await tx.redraftRoster.findMany({
    where: { leagueId: args.leagueId, ownerId: args.ownerId, seasonId: { in: seats.map((s) => s.seasonId) } },
    select: { seasonId: true },
  })
  const takenSeasons = new Set(taken.map((t) => t.seasonId))
  for (const seat of seats) {
    if (takenSeasons.has(seat.seasonId)) continue
    await tx.redraftRoster.update({
      where: { id: seat.id },
      data: {
        ownerId: args.ownerId,
        // Named when a person takes the seat; cleared when it is released.
        managerUserId: args.managerUserId ?? null,
        ...(seat.season?.status === 'complete'
          ? {}
          : { ownerName: args.ownerName, ...(args.teamName ? { teamName: args.teamName } : {}) }),
      },
    })
  }
}

/**
 * Put `userId` in the seat held by `rosterId`.
 *
 * `replaceExisting` lets a commissioner hand a seat that a person already holds to someone else;
 * every self-service path leaves it off, so a held seat is refused.
 */
export async function assignLeagueSeat(
  tx: Db,
  args: {
    leagueId: string
    rosterId: string
    userId: string
    /** Shown as the manager's name; defaults to the user's profile name. */
    displayName?: string | null
    replaceExisting?: boolean
  },
): Promise<AssignLeagueSeatResult> {
  const { leagueId, rosterId, userId } = args

  const [league, snapshot, user] = await Promise.all([
    tx.league.findUnique({ where: { id: leagueId }, select: { platform: true, userId: true, settings: true, leagueVariant: true, leagueType: true } }),
    tx.roster.findFirst({
      where: { id: rosterId, leagueId },
      select: { id: true, platformUserId: true, managerUserId: true, playerData: true, settings: true },
    }),
    tx.appUser.findUnique({ where: { id: userId }, select: { id: true, username: true, displayName: true, email: true, avatarUrl: true } }),
  ])
  if (!league || !snapshot) return { ok: false, code: 'ROSTER_NOT_FOUND', message: 'Roster not found in this league.' }
  if (!user) return { ok: false, code: 'USER_NOT_FOUND', message: 'That user does not exist.' }

  if (!canAccessReservedSurvivorLeague(league.settings, userId)) {
    return { ok: false, code: 'SURVIVOR_INVITE_ONLY', message: SURVIVOR_RESERVED_RELEASE_MESSAGE }
  }
  const takingOrphan = isNativePlatform(league.platform) && isOrphanPlatformUserId(snapshot.platformUserId) && !isRosterManagedBy(snapshot, userId)
  // Serialize orphan ownership with Chimmy activation and its roster writes.
  if (takingOrphan) await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
  const roster = takingOrphan ? await tx.roster.findFirst({
    where: { id: rosterId, leagueId, platformUserId: snapshot.platformUserId, managerUserId: snapshot.managerUserId },
    select: { id: true, platformUserId: true, managerUserId: true, playerData: true, settings: true },
  }) : snapshot
  if (!roster) return { ok: false, code: 'ROSTER_TAKEN', message: 'That team is already claimed.' }
  const previousOwner = roster.platformUserId
  const alreadyHeld = isRosterManagedBy(roster, userId)
  // The key this team is stored under: the manager's user id, or a key of its own for a further team.
  let ownerKey = alreadyHeld ? previousOwner : userId
  if (!alreadyHeld) {
    const previousIsPerson = previousOwner
      ? Boolean(await tx.appUser.findUnique({ where: { id: previousOwner }, select: { id: true } }))
      : false
    if (previousIsPerson && !args.replaceExisting) {
      return { ok: false, code: 'ROSTER_TAKEN', message: 'That team is already claimed.' }
    }
    const other = await tx.roster.findFirst({
      where: { ...managedRosterWhere(leagueId, userId), NOT: { id: rosterId } },
      select: { id: true },
    })
    if (other) {
      // A league that lets a manager run several teams gives each further team a key of its own.
      const allowed = multiTeamManagersSupported(league) && readAllowMultiTeamManagers(league.settings)
      if (!allowed) {
        return { ok: false, code: 'ALREADY_HOLDS_ROSTER', message: 'You already hold a team in this league.' }
      }
      ownerKey = extraTeamOwnerKey(userId, rosterId)
    }
  }

  const profile = await tx.userProfile.findFirst({
    where: { userId },
    select: { displayName: true, sleeperUsername: true },
  })
  const name =
    args.displayName?.trim() ||
    profile?.displayName?.trim() ||
    user.displayName?.trim() ||
    profile?.sleeperUsername?.trim() ||
    user.username?.trim() ||
    user.email?.split('@')[0]?.trim() ||
    'Manager'

  const native = isNativePlatform(league.platform)
  const playerData = asRecord(roster.playerData)
  const foundation = asRecord(playerData.foundation)
  const wasOpenTeam = foundation.openTeam === true

  const team = await tx.leagueTeam.findFirst({
    where: { leagueId, externalId: rosterId },
    select: { id: true, platformUserId: true, claimedByUserId: true, teamName: true, avatarUrl: true },
  })

  const claimed = await tx.roster.updateMany({
    where: { id: rosterId, leagueId, platformUserId: previousOwner },
    data: {
      platformUserId: ownerKey,
      managerUserId: userId,
      ...(Object.keys(foundation).length > 0
        ? {
            playerData: {
              ...playerData,
              foundation: { ...foundation, openTeam: false, claimedBy: userId, claimedAt: new Date().toISOString() },
            } as Prisma.InputJsonValue,
          }
        : {}),
      ...(asRecord(roster.settings).openSlot === true
        ? { settings: { ...asRecord(roster.settings), openSlot: false } as Prisma.InputJsonValue }
        : {}),
    },
  })

  // Another claim may have committed after the ownership read. Never overwrite it.
  if (claimed.count !== 1) return { ok: false, code: 'ROSTER_TAKEN', message: 'That team is already claimed.' }

  if (takingOrphan) {
    const current = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    const settings = { ...asRecord(current?.settings) }
    const managed = { ...asRecord(settings[AF_MANAGED_LINEUPS_KEY]) }
    if (Object.hasOwn(managed, rosterId)) {
      delete managed[rosterId]
      if (Object.keys(managed).length) settings[AF_MANAGED_LINEUPS_KEY] = managed
      else delete settings[AF_MANAGED_LINEUPS_KEY]
      await tx.league.update({ where: { id: leagueId }, data: { settings: settings as Prisma.InputJsonValue } })
    }
  }
  if (native && !alreadyHeld && isSeatPlaceholderUserId(previousOwner)) {
    const automation = { path: ['source'], equals: 'chimmy_autopilot' }
    await tx.waiverClaim.updateMany({
      where: { leagueId, rosterId, status: 'pending', metadata: automation },
      data: { status: 'cancelled', processedAt: new Date(), resultMessage: 'The team has a new manager.' },
    })
    await tx.afLeagueTrade.updateMany({
      where: { leagueId, proposerRosterId: rosterId, status: 'pending', metadata: automation },
      data: { status: 'cancelled', cancelledAt: new Date() },
    })
  }

  // A native open team takes its manager's name; an imported team keeps the name its league gave it.
  const teamName = wasOpenTeam || !team?.teamName ? `${name}'s Team` : team.teamName
  if (team) {
    await tx.leagueTeam.update({
      where: { id: team.id },
      data: {
        ownerName: name,
        teamName,
        // The manager's face on the team: a native open team takes it; an imported team keeps its own.
        ...(user.avatarUrl && (wasOpenTeam || !team.avatarUrl) ? { avatarUrl: user.avatarUrl } : {}),
        claimedByUserId: userId,
        isOrphan: false,
        // `getLeagueRole` trusts these flags on the claimed team, so a new holder must not
        // inherit them: handing the commissioner's team to someone else made them commissioner.
        // Only the league owner holds the head role through a team; co-commissioners are
        // re-granted deliberately, never passed along with a seat.
        ...(alreadyHeld
          ? {}
          : {
              isCommissioner: userId === league.userId,
              isCoCommissioner: false,
              role: userId === league.userId ? 'commissioner' : 'member',
            }),
        // An imported team's platformUserId is its provider manager id, which the provider sync
        // matches on. Only a native team's is ours to overwrite.
        ...(native ? { platformUserId: ownerKey } : {}),
      },
    })
  } else if (native) {
    /*
     * 🛑 A NATIVE SEAT WITH NO TEAM ROW IS A SEAT THE APP CANNOT SEE YOU IN. The redraft routes'
     * member check, the Career Wire, the home brief and the league standings all find your team by
     * `LeagueTeam.claimedByUserId`, and this function only ever UPDATED that row — so a seat whose
     * row was never created (production 2026-10-01: 33 of 120 native rosters have none) was claimed
     * with no team at all. An import's team rows belong to its provider sync and are never created
     * here. An upsert on (leagueId, externalId): a duplicate insert would abort the transaction.
     */
    const seat = {
      ownerName: name,
      teamName,
      ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
      claimedByUserId: userId,
      platformUserId: ownerKey,
      isOrphan: false,
      isCommissioner: userId === league.userId,
      isCoCommissioner: false,
      role: userId === league.userId ? 'commissioner' : 'member',
    }
    await tx.leagueTeam.upsert({
      where: { leagueId_externalId: { leagueId, externalId: rosterId } },
      create: { leagueId, externalId: rosterId, ...seat },
      update: seat,
    })
  }

  const slot = await tx.leagueEntrySlot.findFirst({
    where: { leagueId, rosterId },
    select: { id: true, slotNumber: true, status: true },
  })
  if (slot && slot.status !== 'FILLED') {
    await tx.leagueEntrySlot.update({ where: { id: slot.id }, data: { status: 'FILLED' } })
  }
  const teamNumber = slot?.slotNumber ?? (typeof foundation.slotNumber === 'number' ? foundation.slotNumber : null)

  // Creation reserves a draft slot for every open team, labelled "Open Team N". Claiming the roster
  // must also replace that draft-room label and open flag — in EVERY native league. This was Survivor-
  // only (#2313), so a dynasty or redraft draft room kept showing each joined manager as "Open Team N"
  // until the draft (found by the dynasty simulation, 2026-11-09: 11 of 12 joined managers).
  // A draft already under way too (2026-11-25): a seat claimed mid-draft stayed "Open Team N" on the
  // board and on the clock for the rest of it. The label and flag are display only; no pick is touched.
  if (native) {
    const draft = await tx.draftSession.findFirst({
      where: { leagueId, status: { in: SEAT_LABEL_DRAFT_STATUSES } }, orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: { id: true, slotOrder: true },
    })
    if (draft && Array.isArray(draft.slotOrder)) {
      const order = draft.slotOrder.map((entry) => {
        const row = asRecord(entry)
        return row.rosterId === rosterId ? { ...row, displayName: name, open: false } : entry
      })
      await tx.draftSession.update({ where: { id: draft.id }, data: { slotOrder: order as Prisma.InputJsonValue } })
    }
  }

  await tx.redraftLeagueMember.upsert({
    where: { leagueId_userId: { leagueId, userId } },
    create: {
      leagueId,
      userId,
      role: league.userId === userId ? 'COMMISSIONER' : 'MEMBER',
      teamNumber,
    },
    update: teamNumber != null ? { teamNumber } : {},
  })

  if (!alreadyHeld && previousOwner && args.replaceExisting && previousOwner !== league.userId) {
    // The replaced person no longer holds a seat here.
    await tx.redraftLeagueMember.deleteMany({ where: { leagueId, userId: previousOwner } })
  }

  await moveSeasonOwnership(tx, {
    leagueId,
    fromKeys: seatOwnerKeys(rosterId, previousOwner, team?.platformUserId, team?.claimedByUserId),
    ownerId: ownerKey,
    managerUserId: userId,
    ownerName: name,
    teamName,
  })

  return { ok: true, rosterId, teamNumber, alreadyHeld }
}

/**
 * Take the person out of a seat and leave it open for the next join. The roster, its players and
 * its draft history stay; only the holder changes. A native seat is marked open again so the next
 * code join claims it.
 */
export async function releaseLeagueSeat(
  tx: Db,
  args: { leagueId: string; rosterId: string },
): Promise<{ ok: true; previousOwner: string | null } | { ok: false; code: 'ROSTER_NOT_FOUND' }> {
  const { leagueId, rosterId } = args
  const [league, roster] = await Promise.all([
    tx.league.findUnique({ where: { id: leagueId }, select: { platform: true, userId: true } }),
    tx.roster.findFirst({ where: { id: rosterId, leagueId }, select: { id: true, platformUserId: true, managerUserId: true, playerData: true } }),
  ])
  if (!league || !roster) return { ok: false, code: 'ROSTER_NOT_FOUND' }

  const previousOwner = roster.platformUserId || null
  const vacantId = `orphan-${rosterId}`
  const native = isNativePlatform(league.platform)
  const playerData = asRecord(roster.playerData)
  const foundation = asRecord(playerData.foundation)

  const team = await tx.leagueTeam.findFirst({
    where: { leagueId, externalId: rosterId },
    select: { id: true, platformUserId: true, claimedByUserId: true },
  })

  const released = await tx.roster.updateMany({
    where: { id: rosterId, leagueId, platformUserId: roster.platformUserId, managerUserId: roster.managerUserId },
    data: {
      platformUserId: vacantId,
      managerUserId: null,
      ...(native
        ? {
            playerData: {
              ...playerData,
              foundation: { ...foundation, openTeam: true, claimedBy: null, releasedAt: new Date().toISOString() },
            } as Prisma.InputJsonValue,
          }
        : {}),
    },
  })
  if (released.count !== 1) return { ok: false, code: 'ROSTER_NOT_FOUND' }
  if (team) {
    await tx.leagueTeam.update({
      where: { id: team.id },
      data: {
        claimedByUserId: null,
        isOrphan: true,
        isCommissioner: false,
        isCoCommissioner: false,
        ...(native ? { platformUserId: vacantId } : {}),
      },
    })
  }
  await tx.leagueEntrySlot.updateMany({ where: { leagueId, rosterId }, data: { status: 'OPEN' } })
  // The reverse of the claim above: a seat given up before or during the draft reads "Open Team N" again.
  if (native) {
    const draft = await tx.draftSession.findFirst({
      where: { leagueId, status: { in: SEAT_LABEL_DRAFT_STATUSES } }, orderBy: CURRENT_DRAFT_SESSION_ORDER,
      select: { id: true, slotOrder: true },
    })
    if (draft && Array.isArray(draft.slotOrder)) {
      const order = draft.slotOrder.map((entry) => {
        const row = asRecord(entry)
        return row.rosterId === rosterId
          ? { ...row, displayName: `Open Team ${String(row.slot ?? '')}`, open: true } : entry
      })
      await tx.draftSession.update({ where: { id: draft.id }, data: { slotOrder: order as Prisma.InputJsonValue } })
    }
  }

  const formerManager = roster.managerUserId ?? team?.claimedByUserId ?? previousOwner
  if (native && formerManager && !isSeatPlaceholderUserId(formerManager)) {
    await tx.leagueAuditLog.create({ data: {
      leagueId, entityType: 'roster', entityId: rosterId,
      actionType: FORMER_MANAGER_RELEASE_ACTION, metadata: { managerUserId: formerManager },
    } })
  }

  if (previousOwner) {
    if (previousOwner === league.userId) {
      // The commissioner keeps the league; they just no longer hold a team.
      await tx.redraftLeagueMember.updateMany({ where: { leagueId, userId: previousOwner }, data: { teamNumber: null } })
    } else {
      await tx.redraftLeagueMember.deleteMany({ where: { leagueId, userId: previousOwner } })
    }
  }

  // `roster:<id>` is the season key for a seat nobody holds; the next assignment moves it on.
  await moveSeasonOwnership(tx, {
    leagueId,
    fromKeys: seatOwnerKeys(rosterId, previousOwner, team?.platformUserId, team?.claimedByUserId).filter(
      (k) => k !== `roster:${rosterId}`,
    ),
    ownerId: `roster:${rosterId}`,
    ownerName: 'Open team',
  })

  return { ok: true, previousOwner }
}
