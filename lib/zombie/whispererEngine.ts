import { prisma } from '@/lib/prisma'
import { setWhisperer } from '@/lib/zombie/ZombieOwnerStatusService'
import { notifyCommissioner, notifyZombiePlayer } from '@/lib/zombie/commissionerNotificationService'
import { logAuditEntry } from '@/lib/zombie/auditService'
import { queueAnimation } from '@/lib/zombie/animationEngine'
import { loadZombieNames, resolveManagerName } from '@/lib/zombie/zombieTeamNames'
import { isZombiePolicySport } from './zombieItemPolicy'

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

export type AmbushResult = { ok: boolean; reason?: string; ambushesRemaining?: number }

export const WHISPERER_POWER_KEYS = [
  'power_horde_command',
  'power_dark_whisper',
  'power_infection_override',
  'power_mass_serum_burn',
] as const

type PowerEntry = { key: string; usesLeft: number }

function parseWhispererPowers(json: unknown): PowerEntry[] {
  if (!Array.isArray(json)) return []
  const out: PowerEntry[] = []
  for (const p of json) {
    if (p && typeof p === 'object' && 'key' in p) {
      const o = p as { key: string; usesLeft?: number }
      out.push({ key: String(o.key), usesLeft: typeof o.usesLeft === 'number' ? o.usesLeft : 0 })
    }
  }
  return out
}

export async function selectWhisperer(
  zombieLeagueId: string,
  mode: string,
  manualUserId?: string,
  preserveOtherWhisperers = false,
): Promise<{ whispererRecordId: string; rosterId: string }> {
  const z = await prisma.zombieLeague.findUniqueOrThrow({
    where: { id: zombieLeagueId },
    include: { league: true },
  })

  const leagueId = z.leagueId
  if (z.sport === 'NFL' && !preserveOtherWhisperers) {
    const { startBetaWhispererOffers } = await import('./beta2025RoleWorkflows')
    const result = await startBetaWhispererOffers(leagueId)
    return { whispererRecordId: 'workflowId' in result ? result.workflowId! : '', rosterId: '' }
  }
  const allTeams = await prisma.zombieLeagueTeam.findMany({ where: { leagueId } })
  if (allTeams.length === 0) throw new Error('No zombie team rows — run assignTeams / roster sync first.')
  /*
   * The Whisperer is a person. An open seat (`open-slot-…`) or an orphaned one (`orphan-…`) is a
   * roster nobody plays, and handing it the league's one special role would waste the season — so
   * the draw is among managed teams whenever there are any.
   */
  const managedIds = new Set(
    (await prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } }))
      .filter((r) => r.platformUserId && !/^(open-slot-|orphan-)/.test(r.platformUserId))
      .map((r) => r.id),
  )
  const managedTeams = allTeams.filter((t) => managedIds.has(t.rosterId))
  const teams = managedTeams.length ? managedTeams : allTeams

  let pickRosterId: string | null = null

  if (mode === 'manual') {
    if (!manualUserId) throw new Error('manualUserId required for manual mode')
    const roster = await prisma.roster.findFirst({
      where: { leagueId, platformUserId: manualUserId },
    })
    if (!roster) throw new Error('User is not in this league')
    pickRosterId = roster.id
  } else if (mode === 'veteran_priority') {
    const vets = teams.filter((t) => t.isVeteran)
    const pool = vets.length ? vets : teams
    pickRosterId = shuffle(pool)[0]?.rosterId ?? null
  } else if (mode === 'horde_only') {
    const horde = teams.filter((t) => (t.status ?? '').toLowerCase().includes('zombie'))
    const pool = horde.length ? horde : teams
    pickRosterId = shuffle(pool)[0]?.rosterId ?? null
  } else {
    pickRosterId = shuffle(teams)[0]?.rosterId ?? null
  }

  if (!pickRosterId) throw new Error('Could not select Whisperer')

  const user = await prisma.roster.findUnique({
    where: { id: pickRosterId },
    select: { platformUserId: true },
  })
  const uid = user?.platformUserId ?? 'unknown'

  if (!preserveOtherWhisperers) await setWhisperer(leagueId, pickRosterId)

  // The person's name, else their team's, else the role — never the user id this used to fall back to
  // (`AppUser.displayName` is usually null, so the record carried a uuid shown as the Whisperer's name).
  const displayName =
    (await resolveManagerName(uid)) ??
    (await loadZombieNames(leagueId).then((names) => names.get(pickRosterId!)?.teamName ?? null).catch(() => null)) ??
    'The Whisperer'

  const amb = z.whispererAmbushCount ?? 3
  const rec = await prisma.whispererRecord.upsert({
    where: { zombieLeagueId },
    create: {
      zombieLeagueId,
      userId: uid,
      displayName,
      selectionMode: mode,
      ambushesGranted: amb,
      ambushesRemaining: amb,
      ambushesUsed: 0,
    },
    update: {
      userId: uid,
      displayName,
      selectionMode: mode,
      ambushesGranted: amb,
      ambushesRemaining: amb,
      ambushesUsed: 0,
      wasDefeated: false,
      defeatedAtWeek: null,
      defeatedByUserId: null,
    },
  })

  if (!preserveOtherWhisperers) await prisma.zombieLeagueTeam.updateMany({
    where: { leagueId },
    data: { isWhisperer: false },
  })
  await prisma.zombieLeagueTeam.update({
    where: { leagueId_rosterId: { leagueId, rosterId: pickRosterId } },
    data: {
      isWhisperer: true,
      status: 'Whisperer',
      ambushesRemaining: amb,
    },
  })

  const title = z.whispererIsPublic ? 'The Whisperer has been chosen' : 'A Whisperer exists'
  const content = z.whispererIsPublic
    ? 'The Whisperer has been chosen. The infection begins.'
    : 'A Whisperer exists. Stay alert.'

  await prisma.zombieAnnouncement.create({
    data: {
      zombieLeagueId,
      universeId: z.universeId,
      type: 'whisperer_reveal',
      title,
      content,
      isPublic: z.whispererIsPublic,
    },
  })

  /*
   * Tell the Whisperer — privately. The announcement above goes to the whole league and, in a secret
   * league, says only that one exists; nothing told the chosen manager. `notifyZombiePlayer` writes an
   * in-app row only (no push), visible to that user alone. Not `pushSpoilerSafe`: that rewrites the stored
   * title to "League update", and nothing reads `meta.inAppTitle` back, so the Whisperer would never learn.
   */
  if (uid !== 'unknown' && !/^(open-slot-|orphan-|roster:)/.test(uid)) {
    await notifyZombiePlayer(uid, 'whisperer_selected', "You're the Whisperer", {
      severity: 'high',
      body: z.whispererIsPublic
        ? `${z.league?.name ?? 'Your Zombie league'}: every Survivor you beat turns. The whole league knows it's you.`
        : `${z.league?.name ?? 'Your Zombie league'}: every Survivor you beat turns. Nobody else knows — keep it that way.`,
      meta: { leagueId },
    }).catch(() => {})
  }

  await queueAnimation(
    leagueId,
    z.currentWeek ?? 1,
    'whisperer_selected',
    uid,
    { rosterId: pickRosterId },
    undefined,
    undefined,
    7000,
  ).catch(() => {})

  return { whispererRecordId: rec.id, rosterId: pickRosterId }
}

export async function applyAmbush(
  zombieLeagueId: string,
  whispererUserId: string,
  targetUserId: string,
  week: number,
  ambushType: string,
): Promise<AmbushResult> {
  const rec = await prisma.whispererRecord.findUnique({ where: { zombieLeagueId } })
  if (!rec || rec.userId !== whispererUserId) return { ok: false, reason: 'Not the Whisperer' }
  if ((rec.ambushesRemaining ?? 0) <= 0) return { ok: false, reason: 'No ambushes remaining' }

  const z = await prisma.zombieLeague.findUnique({ where: { id: zombieLeagueId } })
  if (!z) return { ok: false, reason: 'League not found' }
  // Rules: an ambush rewrites the current week's matchups. Legacy single-target types stay only for
  // historical rows and unsupported sports; every supported sport uses the verified remap.
  if (isZombiePolicySport(z.sport)) return { ok: false, reason: 'Use the verified matchup remap in the Zombie tab. Nothing was spent.' }

  const left = (rec.ambushesRemaining ?? 0) - 1
  await prisma.whispererRecord.update({
    where: { id: rec.id },
    data: {
      ambushesRemaining: left,
      ambushesUsed: (rec.ambushesUsed ?? 0) + 1,
    },
  })

  await prisma.zombieAnnouncement.create({
    data: {
      zombieLeagueId,
      universeId: z.universeId,
      type: 'commissioner_note',
      title: `Ambush (${ambushType})`,
      content: `An ambush was resolved for week ${week}. Target roster obscured for audit.`,
      targetUserId,
      week,
    },
  })

  await logAuditEntry(zombieLeagueId, {
    category: 'ambush_use',
    action: 'AMBUSH_EXECUTED',
    description: `Ambush ${ambushType} executed for week ${week}.`,
    week,
    actorUserId: whispererUserId,
    targetUserId,
    actorRole: 'whisperer',
  }).catch(() => {})

  return { ok: true, ambushesRemaining: left }
}

export async function handleWhispererDefeat(
  zombieLeagueId: string,
  defeatedByUserId: string,
  week: number,
  defeatedWhispererUserId?: string,
): Promise<void> {
  const policyLeague = await prisma.zombieLeague.findUnique({ where: { id: zombieLeagueId }, select: { sport: true } })
  if (policyLeague?.sport === 'NFL') throw new Error('2025 NFL succession must resolve through its sealed combat workflow.')
  if (defeatedWhispererUserId) {
    const co = await prisma.zombieCoWhisperer.findUnique({
      where: { zombieLeagueId_userId: { zombieLeagueId, userId: defeatedWhispererUserId } },
    })
    if (co && !co.wasDefeated) {
      const z = await prisma.zombieLeague.findUnique({ where: { id: zombieLeagueId } })
      if (!z) return
      const roster = await prisma.roster.findFirst({
        where: { leagueId: z.leagueId, platformUserId: defeatedWhispererUserId },
      })
      await prisma.$transaction(async (tx) => {
        await tx.zombieCoWhisperer.update({
          where: { id: co.id },
          data: { wasDefeated: true, defeatedAtWeek: week, ambushesRemaining: 0 },
        })
        if (roster) await tx.zombieLeagueTeam.update({
          where: { leagueId_rosterId: { leagueId: z.leagueId, rosterId: roster.id } },
          data: { status: 'Zombie', isWhisperer: false, weekBecameZombie: week },
        })
      })
      await notifyCommissioner(z.leagueId, 'whisperer_overthrown', 'Second Whisperer defeated',
        'The second Whisperer joined the Horde; the first seat remains active.', { week, relatedUserId: defeatedWhispererUserId })
      return
    }
  }
  const rec = await prisma.whispererRecord.findUnique({ where: { zombieLeagueId } })
  if (defeatedWhispererUserId && rec?.userId !== defeatedWhispererUserId) return
  if (!rec) return

  await prisma.whispererRecord.update({
    where: { id: rec.id },
    data: {
      wasDefeated: true,
      defeatedAtWeek: week,
      defeatedByUserId,
    },
  })

  const rule = rec.postDefeatRule ?? 'commissioner_decides'
  const z = await prisma.zombieLeague.findUnique({ where: { id: zombieLeagueId } })
  if (!z) return

  const leagueId = z.leagueId
  const oldWhispererRoster = await prisma.roster.findFirst({
    where: { leagueId, platformUserId: rec.userId },
  })

  async function demoteOldToZombie() {
    if (!oldWhispererRoster) return
    await prisma.zombieLeagueTeam.update({
      where: { leagueId_rosterId: { leagueId, rosterId: oldWhispererRoster.id } },
      data: { status: 'Zombie', isWhisperer: false },
    })
  }

  if (rule === 'new_whisperer_emerges') {
    const carry = Math.max(1, Math.floor((rec.ambushesRemaining ?? 0) / 2))
    await demoteOldToZombie()
    await selectWhisperer(zombieLeagueId, 'horde_only', undefined, true)
    const newRec = await prisma.whispererRecord.findUnique({ where: { zombieLeagueId } })
    if (newRec) {
      await prisma.whispererRecord.update({
        where: { id: newRec.id },
        data: { ambushesGranted: carry, ambushesRemaining: carry },
      })
    }
    await prisma.zombieAnnouncement.create({
      data: {
        zombieLeagueId,
        universeId: z.universeId,
        type: 'whisperer_reveal',
        title: 'The Whisperer has fallen — a new one rises',
        content: 'The Whisperer has fallen — a new one rises from the Horde.',
        week,
      },
    })
    return
  }

  if (rule === 'whisperer_demoted_to_zombie') {
    await demoteOldToZombie()
    await prisma.zombieAnnouncement.create({
      data: {
        zombieLeagueId,
        universeId: z.universeId,
        type: 'horde_update',
        title: 'Whisperer cast down',
        content: 'The Whisperer joins the Horde. No successor is chosen.',
        week,
      },
    })
    return
  }

  if (rule === 'season_escalation') {
    await notifyCommissioner(
      leagueId,
      'new_whisperer_needed',
      'Season escalation',
      'Whisperer defeated — review immune week and horde surge options.',
      {
        urgency: 'critical',
        week,
        relatedUserId: rec.userId,
      },
    )
    await prisma.zombieAnnouncement.create({
      data: {
        zombieLeagueId,
        universeId: z.universeId,
        type: 'commissioner_note',
        title: 'The island escalates',
        content: 'The Whisperer endures under escalation rules. The Horde surges.',
        week,
      },
    })
    return
  }

  if (rule === 'commissioner_decides') {
    await notifyCommissioner(
      leagueId,
      'commissioner_override_required',
      'Whisperer defeat — decision needed',
      'Pause whisperer mechanics until the commissioner decides next steps.',
      {
        urgency: 'critical',
        requiresAction: true,
        week,
        relatedUserId: rec.userId,
      },
    )
    return
  }

  await prisma.zombieAnnouncement.create({
    data: {
      zombieLeagueId,
      universeId: z.universeId,
      type: 'season_end',
      title: 'Whisperer defeated',
      content: `The Whisperer was defeated in week ${week}. Rule: ${rule}`,
      week,
    },
  })
}

export async function activateWhispererPower(
  leagueId: string,
  userId: string,
  powerKey: string,
  _rawMessage: string,
): Promise<void> {
  const z = await prisma.zombieLeague.findUnique({ where: { leagueId } })
  if (!z) throw new Error('Zombie league not found')
  if (z.sport === 'NFL') throw new Error('Extra powers are not part of the approved 2025 policy. Nothing was spent.')
  const rec = await prisma.whispererRecord.findUnique({ where: { zombieLeagueId: z.id } })
  if (!rec || rec.userId !== userId) throw new Error('Not the Whisperer')

  const defaults: Record<string, number> = {
    power_horde_command: 1,
    power_dark_whisper: 2,
    power_infection_override: 1,
    power_mass_serum_burn: 1,
  }

  const powers = parseWhispererPowers(rec.activePowers)
  let entry = powers.find((p) => p.key === powerKey)
  if (!entry) {
    const u = defaults[powerKey] ?? 0
    if (u <= 0) throw new Error('Unknown power')
    entry = { key: powerKey, usesLeft: u }
    powers.push(entry)
  }
  if (entry.usesLeft <= 0) throw new Error('No uses left for this power')
  entry.usesLeft -= 1

  await prisma.whispererRecord.update({
    where: { id: rec.id },
    data: { activePowers: powers },
  })

  await notifyCommissioner(leagueId, 'ambush_used', `Whisperer power: ${powerKey}`, `Activated (week ${z.currentWeek}).`, {
    urgency: 'high',
    relatedUserId: userId,
    week: z.currentWeek || null,
  })

  await prisma.zombieAnnouncement.create({
    data: {
      zombieLeagueId: z.id,
      universeId: z.universeId,
      type: 'commissioner_note',
      title: 'Whisperer power',
      content: `Power ${powerKey} resonates across the island.`,
      week: z.currentWeek || 1,
    },
  })
}

/** Fill the independent second seat only after the primary seat exists. */
export async function selectSecondWhisperer(zombieLeagueId: string, mode: string): Promise<{ whispererRecordId: string; rosterId: string }> {
  const z = await prisma.zombieLeague.findUniqueOrThrow({ where: { id: zombieLeagueId } })
  if (z.whispererCount !== 2 || z.experienceMode === 'simple' || !['NBA', 'NHL', 'MLB'].includes(z.sport.toUpperCase())) {
    throw new Error('This league does not allow a second Whisperer.')
  }
  const primary = await prisma.whispererRecord.findUnique({ where: { zombieLeagueId } })
  if (!primary) throw new Error('Select the first Whisperer before filling the second seat.')
  const existing = await prisma.zombieCoWhisperer.findFirst({ where: { zombieLeagueId } })
  if (existing) {
    const roster = await prisma.roster.findFirst({ where: { leagueId: z.leagueId, platformUserId: existing.userId } })
    if (!roster) throw new Error('Second Whisperer roster is missing.')
    return { whispererRecordId: existing.id, rosterId: roster.id }
  }
  const [teams, rosters] = await Promise.all([
    prisma.zombieLeagueTeam.findMany({ where: { leagueId: z.leagueId, status: 'Survivor' } }),
    prisma.roster.findMany({ where: { leagueId: z.leagueId }, select: { id: true, platformUserId: true } }),
  ])
  const managed = teams.filter((team) => {
    const owner = rosters.find((roster) => roster.id === team.rosterId)?.platformUserId
    return owner && !/^(open-slot-|orphan-)/.test(owner) && owner !== primary.userId
  })
  if (!managed.length) throw new Error('No eligible manager for the second Whisperer seat.')
  const veterans = managed.filter((team) => team.isVeteran)
  const pool = mode === 'veteran_priority' && veterans.length ? veterans : managed
  const picked = shuffle(pool)[0]
  const userId = rosters.find((roster) => roster.id === picked.rosterId)?.platformUserId
  if (!userId) throw new Error('Second Whisperer manager is missing.')
  const displayName = (await resolveManagerName(userId)) ??
    (await loadZombieNames(z.leagueId).then((names) => names.get(picked.rosterId)?.teamName ?? null).catch(() => null)) ??
    'The Whisperer'
  const ambushes = z.whispererAmbushCount
  const record = await prisma.$transaction(async (tx) => {
    const rec = await tx.zombieCoWhisperer.create({
      data: {
        zombieLeagueId, userId, displayName, selectionMode: mode,
        ambushesGranted: ambushes, ambushesRemaining: ambushes,
        isPubliclyRevealed: z.whispererIsPublic,
      },
    })
    await tx.zombieLeagueTeam.update({
      where: { leagueId_rosterId: { leagueId: z.leagueId, rosterId: picked.rosterId } },
      data: { status: 'Whisperer', isWhisperer: true, ambushesRemaining: ambushes },
    })
    return rec
  })
  await prisma.zombieAnnouncement.create({
    data: {
      zombieLeagueId, universeId: z.universeId, type: 'whisperer_reveal',
      title: z.whispererIsPublic ? 'A second Whisperer has been chosen' : 'Another Whisperer exists',
      content: z.whispererIsPublic ? 'A second Whisperer has joined the Horde.' : 'Another Whisperer exists. Stay alert.',
      isPublic: z.whispererIsPublic,
    },
  })
  await notifyZombiePlayer(userId, 'whisperer_selected', "You're a Whisperer", {
    severity: 'high',
    body: 'You are the second Whisperer. Your ambush balance is independent. Survivors and Whisperers may trade; Zombies cannot.',
    meta: { leagueId: z.leagueId },
  }).catch(() => {})
  return { whispererRecordId: record.id, rosterId: picked.rosterId }
}
