import { removeFinancialReportCopy, stripMoneyLines, type OutbreakReport } from './outbreakReport'
import { WEAPON_LABELS } from './beta2025Items'
import { pinOutbreakReport } from './outbreakReportPin'
import { prisma } from '@/lib/prisma'
import { toPrismaJsonInput } from '@/lib/prisma-json'
import { notifyCommissioner } from '@/lib/zombie/commissionerNotificationService'
import { queueAnimation } from '@/lib/zombie/animationEngine'
import { isRevivedSurvivor } from '@/lib/zombie/weeklyUpdateSurvivors'

export type ZombieWeeklyUpdateDraft = {
  header: string
  sectionWhisperer: string
  sectionZombies: string
  sectionSurvivors: string
  sectionMoney?: string
  sectionBashingsMaulings: string
  sectionNewInfections: string
  sectionRevivals?: string
  sectionInventory?: string
  sectionDangerMatchups?: string
  sectionUniverseMovement?: string
  footer: string
  report?: OutbreakReport
  meta: {
    hordeSize: number
    prevHordeSize: number
    week: number
    leagueName: string
    experienceMode?: 'simple' | 'enhanced'
  }
}

export async function getResolutionForWeek(zombieLeagueId: string, week: number) {
  return prisma.zombieWeeklyResolution.findUnique({
    where: { zombieLeagueId_week: { zombieLeagueId, week } },
  })
}

async function displayNameForUser(leagueId: string, userId: string): Promise<string> {
  const roster = await prisma.roster.findFirst({
    where: { leagueId, platformUserId: userId },
  })
  if (roster) {
    const zt = await prisma.zombieLeagueTeam.findUnique({
      where: { leagueId_rosterId: { leagueId, rosterId: roster.id } },
      select: { displayName: true, fantasyTeamName: true },
    })
    if (zt?.fantasyTeamName?.trim()) return zt.fantasyTeamName.trim()
    if (zt?.displayName?.trim()) return zt.displayName.trim()
  }
  const u = await prisma.appUser.findUnique({
    where: { id: userId },
    select: { displayName: true, username: true },
  })
  return u?.displayName?.trim() || u?.username?.trim() || userId
}

export async function buildWeeklyUpdate(leagueId: string, week: number): Promise<ZombieWeeklyUpdateDraft> {
  const z = await prisma.zombieLeague.findUnique({
    where: { leagueId },
    include: {
      teams: true,
      whispererRecord: true,
      coWhisperers: true,
      level: true,
      universe: true,
    },
  })
  if (!z) throw new Error('Zombie league not found')

  const leagueName = z.name?.trim() || 'Zombie League'
  const tierLabel = z.level?.tierLabel ?? z.level?.name ?? null
  const header = `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
🧟 ${leagueName} — WEEK ${week} SURVIVOR REPORT
${tierLabel ? `${tierLabel} | ` : ''}${z.sport} | Season ${z.season}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`

  const whisperers = (z.whispererRecord ? [z.whispererRecord, ...(z.coWhisperers ?? [])] : (z.coWhisperers ?? [])).filter(record => !record.wasDefeated)
  const hiddenIds = new Set(whisperers.filter(record => !z.whispererIsPublic || record.isPubliclyRevealed === false).map(record => record.userId))
  const nameForUser = (userId: string) =>
    hiddenIds.has(userId) ? Promise.resolve('Hidden Whisperer') : displayNameForUser(leagueId, userId)
  const whispererLines = whisperers.map((record, index) =>
    `${!hiddenIds.has(record.userId) ? record.displayName : `Identity hidden #${index + 1}`} — ${record.ambushesRemaining} ambushes remaining`)
  const hordeSize = z.teams.filter((t) => t.status === 'Zombie').length
  const survivors = z.teams.filter(t => t.status === 'Survivor' || t.status.toLowerCase().includes('revived'))
  const survivorCount = survivors.length

  const ambushes = await prisma.zombieAmbushAction.findMany({
    where: { zombieLeagueId: z.id, week },
    take: 3,
  })
  const ambushSummary =
    ambushes.length === 0
      ? 'None declared'
      : ambushes.map((a) => a.ambushType).join(', ')

  const sectionWhisperer = `🎭 THE WHISPERERS (${whisperers.length})
${whispererLines.join('\n') || 'None selected'}
Horde under command: ${hordeSize} Zombies
This week's ambush: ${ambushSummary}`

  const zombies = z.teams.filter((t) => t.status === 'Zombie')
  const zombieLines: string[] = []
  for (const t of zombies) {
    const nm = await nameForUser( (await rosterUserId(t.rosterId)) ?? t.rosterId)
    const by = t.killedByUserId ? await nameForUser( t.killedByUserId) : '—'
    zombieLines.push(`🧟 ${nm} — Week turned: ${t.weekBecameZombie ?? '?'} — Infected by: ${by}`)
  }
  const newInf = await prisma.zombieInfectionEvent.findMany({
    where: { zombieLeagueId: z.id, week },
  })
  const newList: string[] = []
  for (const ev of newInf) {
    newList.push(
      `${await nameForUser( ev.victimUserId)} ← ${await nameForUser( ev.infectorUserId)}`,
    )
  }

  const sectionZombies = `🧟 THE HORDE (${zombies.length} strong)
${zombieLines.length ? zombieLines.join('\n') : '—'}
New this week: ${newList.length ? newList.join('; ') : 'None'}`

  const survLines: string[] = []
  for (const t of survivors) {
    const uid = await rosterUserId(t.rosterId)
    const nm = uid ? await nameForUser( uid) : t.rosterId
    survLines.push(`🧍 ${nm} — Record: ${t.wins}-${t.losses} — PF: ${(t.pointsFor ?? 0).toFixed(1)}`)
  }
  const revived = z.teams.filter(isRevivedSurvivor)
  const revivedNames: string[] = []
  for (const r of revived) {
    const uid = await rosterUserId(r.rosterId)
    if (uid) revivedNames.push(await nameForUser( uid))
  }
  const sectionSurvivors = `🧍 SURVIVORS (${survivorCount} remaining)
${survLines.length ? survLines.join('\n') : '—'}
${revivedNames.length ? `⚡ REVIVED: ${revivedNames.join(', ')}` : ''}`

  let sectionMoney: string | undefined
  if (z.isPaid && z.updateIncludeMoney) {
    const payout = await prisma.zombieExternalWeeklyPayout.findUnique({
      where: { zombieLeagueId_week: { zombieLeagueId: z.id, week } },
    })
    const winner = payout ? await prisma.roster.findUnique({ where: { id: payout.winnerRosterId }, select: { platformUserId: true } }) : null
    const winnerName = winner?.platformUserId ? await nameForUser( winner.platformUserId) : '—'
    sectionMoney = payout
      ? `💰 THIRD-PARTY WEEKLY PRIZE\n${winnerName} — $${(payout.amountCents / 100).toFixed(2)} (${payout.status}; ${payout.providerName})`
      : '💰 THIRD-PARTY WEEKLY PRIZE\nNo external prize amount recorded for this week.'
  }

  const bash = await prisma.zombieBashingEvent.findMany({ where: { leagueId, week } })
  const maul = await prisma.zombieMaulingEvent.findMany({ where: { leagueId, week } })
  const bashLines = await Promise.all(
    bash.map(async (b) => {
      const wn = await nameForUser( b.winnerUserId)
      const ln = await nameForUser( b.loserUserId)
      return `🔥 BASHING: ${wn} defeated ${ln} by ${b.margin.toFixed(1)} pts`
    }),
  )
  const maulLines = await Promise.all(
    maul.map(async (m) => {
      const mn = await nameForUser( m.maulerUserId)
      const vn = await nameForUser( m.victimUserId)
      return `💀 MAULING: ${mn} destroyed ${vn} by ${m.margin.toFixed(1)} pts`
    }),
  )
  const sectionBashingsMaulings = `⚔️ COMBAT EVENTS
${[...bashLines, ...maulLines].join('\n') || '—'}`

  const infLines = await Promise.all(
    newInf.map(async (ev) => {
      const v = await nameForUser( ev.victimUserId)
      const i = await nameForUser( ev.infectorUserId)
      return `${v} turned by ${i} — margin: ${ev.scoreDifference.toFixed(1)} pts`
    }),
  )
  const sectionNewInfections = `🩸 NEW INFECTIONS (Week ${week})
${infLines.length ? infLines.join('\n') : 'None'}`

  let sectionInventory: string | undefined
  const awardLines: string[] = []
  if (z.updateIncludeInventory) {
    const items = await prisma.zombieTeamItem.findMany({
      where: { team: { leagueId } },
    })
    const serums = items.filter((i) => i.itemType.includes('serum') && !i.isUsed).length
    const awardedWeapons = items.filter((i) => i.acquiredAtWeek === week && i.itemType.startsWith('weapon_'))
    const awardedSerums = items.filter((i) => i.acquiredAtWeek === week && i.itemType.includes('serum'))
    const serumAwards = await prisma.zombieResourceLedgerEntry.findMany({
      where: { leagueId, week, resourceType: 'serum', delta: { gt: 0 } },
      select: { rosterId: true, delta: true },
    })
    for (const item of awardedWeapons) awardLines.push(`${await nameForUser( item.userId)} won ${item.itemLabel}`)
    for (const item of awardedSerums) awardLines.push(`${await nameForUser( item.userId)} won ${item.itemLabel} (${item.acquiredReason ?? 'weekly award'})`)
    for (const award of serumAwards) {
      const owner = await prisma.roster.findUnique({ where: { id: award.rosterId }, select: { platformUserId: true } })
      if (owner?.platformUserId) awardLines.push(`${await nameForUser( owner.platformUserId)} won ${award.delta} serum${award.delta === 1 ? '' : 's'}`)
    }
    const weapons = items.filter((i) => i.itemType.startsWith('weapon_') && !i.isUsed)
    const bomb = weapons.some((i) => i.itemType === 'weapon_bomb')
    sectionInventory = `🎒 ITEM INVENTORY SNAPSHOT
Serums held: ${serums}
Weapons held: ${weapons.length} (${[...new Set(weapons.map((w) => w.itemType))].join(', ') || 'none'})
Bomb status: ${bomb ? 'Held' : 'None'}\nThis week's awards: ${awardLines.join('; ') || 'None recorded'}`
  }

  let sectionDangerMatchups: string | undefined
  const danger: string[] = []
  if (z.updateIncludeDanger) {
    const season = await prisma.redraftSeason.findFirst({ where: { leagueId, season: z.season } })
    const nextWeek = week + 1
    if (season && z.hordeTakeoverWeek == null) {
      const mm = await prisma.redraftMatchup.findMany({
        where: { seasonId: season.id, week: nextWeek },
      })
      for (const m of mm) {
        if (!m.awayRosterId) continue
        const h = await redraftOwnerStatus(leagueId, m.homeRosterId)
        const a = await redraftOwnerStatus(leagueId, m.awayRosterId)
        const pair = infectionRiskPair(h, a)
        if (pair && h && a) danger.push(!z.whispererIsPublic && pair === 'Whisperer threat'
          ? 'A Survivor faces a hidden Horde threat'
          : `${await nameForUser(h.userId)} vs ${await nameForUser(a.userId)} — ${pair}`)
      }
    }
    sectionDangerMatchups = `⚠️ DANGER MATCHUPS — WEEK ${nextWeek}
${danger.join('\n') || '—'}`
  }

  let sectionUniverseMovement: string | undefined
  if (z.updateIncludeUniverse && z.universeId) {
    const stats = await prisma.zombieUniverseStat.findMany({
      where: { universeId: z.universeId, season: z.season },
      orderBy: { universeRank: 'asc' },
      take: 8,
    })
    const promote = stats.slice(0, 2).map((s) => s.displayName)
    const relegate = stats.slice(-2).map((s) => s.displayName)
    sectionUniverseMovement = `🌍 UNIVERSE PROJECTION
On track for promotion: ${promote.join(', ') || '—'}
At risk of relegation: ${relegate.join(', ') || '—'}
Current tier rank: (see universe hub)`
  }

  // ── v2 Outbreak Report details: top scorer, weapons, steals, ambush note, horde status ──
  const teamName = (rosterId: string) => {
    const t = z.teams.find(team => team.rosterId === rosterId)
    return t?.fantasyTeamName?.trim() || t?.displayName?.trim() || 'A team'
  }
  const resolutionRow = await prisma.zombieWeeklyResolution.findUnique({
    where: { zombieLeagueId_week: { zombieLeagueId: z.id, week } },
  }).catch(() => null)
  const itemEvents = readItemEvents(resolutionRow?.itemEvents)
  const weaponLines = itemEvents.awards.filter(a => a.itemType.startsWith('weapon_'))
    .map(a => `${teamName(a.rosterId)} earned ${WEAPON_LABELS[a.itemType] ?? 'a weapon'}`)
  const stealLines = itemEvents.transfers.map(t => `${teamName(t.toRosterId)} took an item from ${teamName(t.fromRosterId)}`)
  const highScoreSerum = itemEvents.awards.find(a => a.reason === 'weekly_high_score')
  let topScorer: OutbreakReport['topScorer']
  const weekSeason = await prisma.redraftSeason.findFirst({ where: { leagueId, season: z.season } }).catch(() => null)
  if (weekSeason) {
    const played = await prisma.redraftMatchup.findMany({ where: { seasonId: weekSeason.id, week } }).catch(() => [])
    let best: { rosterId: string; score: number } | null = null
    for (const m of played ?? []) {
      for (const [rid, score] of [[m.homeRosterId, m.homeScore], [m.awayRosterId, m.awayScore]] as const) {
        if (rid && typeof score === 'number' && (!best || score > best.score)) best = { rosterId: rid, score }
      }
    }
    if (best && best.score > 0) {
      const owner = await redraftOwnerStatus(leagueId, best.rosterId)
      if (owner) topScorer = { name: await nameForUser(owner.userId), points: Math.round(best.score * 100) / 100, serum: Boolean(highScoreSerum) }
    }
  }
  if (!topScorer && highScoreSerum) topScorer = { name: teamName(highScoreSerum.rosterId), points: 0, serum: true }
  const ambushNote = ambushes.length
    ? (z.whispererIsPublic ? `The Whisperer played ${ambushSummary}.` : 'The Whisperer struck from the shadows this week.')
    : undefined
  const hordeStatus: NonNullable<OutbreakReport['horde']> = {
    status: z.hordeTakeoverWeek != null ? 'takeover' : survivorCount === 0 && hordeSize > 0 ? 'takeover' : newInf.length ? 'spreading' : 'contained',
    takeoverWeek: z.hordeTakeoverWeek ?? null,
  }
  const nextWeekLine = hordeStatus.status === 'takeover'
    ? 'Outbreak complete — regular matchups continue, no serums are awarded.'
    : danger.length ? `${danger.length} Survivor${danger.length === 1 ? '' : 's'} on the Chompin’ Block in Week ${week + 1}.`
      : `Week ${week + 1}: no Survivor faces the Horde.`

  const prevRes = await prisma.zombieWeeklyResolution.findFirst({
    where: { zombieLeagueId: z.id, week: week - 1 },
  })
  const prevHorde = prevRes?.hordeSize ?? hordeSize

  const footer = `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Next update: After the next week settles.
Questions? Tag @Chimmy in chat.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`

  return {
    header,
    sectionWhisperer,
    sectionZombies,
    sectionSurvivors,
    sectionMoney,
    sectionBashingsMaulings,
    sectionNewInfections,
    sectionInventory,
    sectionDangerMatchups,
    sectionUniverseMovement,
    footer,
    report: {
      week, survivors: survivorCount, zombies: hordeSize, whisperers: whisperers.length,
      infections: infLines, revivals: revivedNames, items: awardLines, combat: [...bashLines, ...maulLines], danger,
      roster: [...whispererLines, ...survLines, ...zombieLines],
      extras: [z.hordeTakeoverWeek != null ? 'The Horde took over in Week ' + z.hordeTakeoverWeek + '. Regular matchups continue.' : null, sectionUniverseMovement].filter((line): line is string => Boolean(line)),
      ...(sectionMoney ? { prize: sectionMoney } : {}),
      leagueName, sport: String(z.sport ?? '').slice(0, 16) || undefined, ...(tierLabel ? { tier: tierLabel } : {}),
      ...(topScorer ? { topScorer } : {}), weapons: weaponLines, steals: stealLines,
      ...(ambushNote ? { ambush: ambushNote } : {}), horde: hordeStatus, nextWeek: nextWeekLine,
    },
    meta: { hordeSize, prevHordeSize: prevHorde, week, leagueName, experienceMode: z.experienceMode === 'simple' ? 'simple' : 'enhanced' },
  }
}

type ItemEventsReceipt = {
  awards: Array<{ rosterId: string; itemType: string; reason: string }>
  transfers: Array<{ itemId: string; fromRosterId: string; toRosterId: string }>
}

/** The settlement receipt `settleBetaItems` stores on the week's resolution; anything else reads empty. */
export function readItemEvents(value: unknown): ItemEventsReceipt {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<ItemEventsReceipt>
  return {
    awards: Array.isArray(v.awards) ? v.awards.filter(a => a && typeof a.rosterId === 'string' && typeof a.itemType === 'string') : [],
    transfers: Array.isArray(v.transfers) ? v.transfers.filter(t => t && typeof t.fromRosterId === 'string' && typeof t.toRosterId === 'string') : [],
  }
}

/** Free leagues: every money line leaves the report, not just the prize section. */
export function freeLeagueReport(report: OutbreakReport): OutbreakReport {
  return {
    ...report, prize: undefined,
    extras: stripMoneyLines(report.extras), items: stripMoneyLines(report.items), roster: stripMoneyLines(report.roster),
  }
}

async function rosterUserId(rosterId: string): Promise<string | null> {
  const r = await prisma.roster.findUnique({ where: { id: rosterId }, select: { platformUserId: true } })
  return r?.platformUserId ?? null
}

async function redraftOwnerStatus(
  leagueId: string,
  redraftRosterId: string,
): Promise<{ userId: string; status: string } | null> {
  const rr = await prisma.redraftRoster.findUnique({
    where: { id: redraftRosterId },
    select: { ownerId: true },
  })
  if (!rr) return null
  const roster = await prisma.roster.findFirst({
    where: { leagueId, platformUserId: rr.ownerId },
    select: { id: true },
  })
  if (!roster) return { userId: rr.ownerId, status: 'Survivor' }
  const zt = await prisma.zombieLeagueTeam.findUnique({
    where: { leagueId_rosterId: { leagueId, rosterId: roster.id } },
    select: { status: true },
  })
  return { userId: rr.ownerId, status: zt?.status ?? 'Survivor' }
}

function infectionRiskPair(
  h: { userId: string; status: string } | null,
  a: { userId: string; status: string } | null,
): string | null {
  if (!h || !a) return null
  const hs = h.status.toLowerCase()
  const as = a.status.toLowerCase()
  if (hs.includes('survivor') && (as.includes('zombie') || as.includes('whisperer'))) {
    return as.includes('whisperer') ? 'Whisperer threat' : 'Zombie threat'
  }
  if (as.includes('survivor') && (hs.includes('zombie') || hs.includes('whisperer'))) {
    return hs.includes('whisperer') ? 'Whisperer threat' : 'Zombie threat'
  }
  return null
}

export function composeWeeklyUpdateBody(d: ZombieWeeklyUpdateDraft): string {
  if (d.meta.experienceMode === 'simple') {
    return [
      d.header, d.sectionWhisperer, d.sectionNewInfections, d.sectionRevivals,
      d.sectionInventory, d.sectionMoney, d.sectionDangerMatchups, d.footer,
    ].filter(Boolean).join('\n\n')
  }
  const parts = [
    d.header,
    d.sectionWhisperer,
    d.sectionZombies,
    d.sectionSurvivors,
    d.sectionMoney,
    d.sectionBashingsMaulings,
    d.sectionNewInfections,
    d.sectionRevivals,
    d.sectionInventory,
    d.sectionDangerMatchups,
    d.sectionUniverseMovement,
    d.footer,
  ].filter(Boolean)
  return parts.join('\n\n')
}

export async function postWeeklyUpdate(leagueId: string, week: number, draft: ZombieWeeklyUpdateDraft): Promise<void> {
  const z = await prisma.zombieLeague.findUnique({ where: { leagueId } })
  if (!z) throw new Error('Zombie league not found')
  if (z.correctionHoldFromWeek != null) throw new Error('Weekly reports are held during reviewed stat-correction recovery.')
  const body = z.isPaid ? composeWeeklyUpdateBody(draft) : removeFinancialReportCopy(composeWeeklyUpdateBody({ ...draft, sectionMoney: undefined }))
  const report = draft.report && !z.isPaid ? freeLeagueReport(draft.report) : draft.report
  const key = `zombie-weekly:${z.id}:${week}`
  const existing = await prisma.zombieAnnouncement.findUnique({ where: { idempotencyKey: key } })
  if (existing?.isPosted) return
  if (!existing) {
    const legacyPosted = await prisma.zombieAnnouncement.findFirst({
      where: { zombieLeagueId: z.id, week, type: 'weekly_update', isPosted: true },
      select: { id: true },
    })
    if (legacyPosted) return
  }

  if (z.weeklyUpdateApproval || !z.weeklyUpdateAutoPost) {
    const ann = await prisma.zombieAnnouncement.upsert({
      where: { idempotencyKey: key },
      create: {
        zombieLeagueId: z.id, universeId: z.universeId, type: 'weekly_update',
        title: `Week ${week} — Horde report`, content: body, week,
        isPosted: false, isPublic: true, idempotencyKey: key,
      },
      update: { content: body },
    })
    // Auto-post off without approval used to drop the report silently; it is now a draft the commissioner is told about.
    if (!existing) {
      await notifyCommissioner(leagueId, 'weekly_resolution_complete', 'Weekly update ready', `Week ${week} Outbreak Report is ready to review and post.`, {
        week, relatedEventId: ann.id, relatedEventType: 'ZombieAnnouncement', requiresAction: true,
      })
    }
    return
  }

  const lg = await prisma.league.findUnique({ where: { id: leagueId }, select: { userId: true } })
  if (!lg?.userId) throw new Error('League owner not found for weekly chat post')
  await prisma.$transaction(async (tx) => {
    const ann = await tx.zombieAnnouncement.upsert({
      where: { idempotencyKey: key },
      create: {
        zombieLeagueId: z.id, universeId: z.universeId, type: 'weekly_update',
        title: `Week ${week} — Horde report`, content: body, week,
        isPosted: false, isPublic: true, idempotencyKey: key,
      },
      update: { content: body },
    })
    const message = await tx.leagueChatMessage.upsert({
      where: { zombieWeeklyAnnouncementId: ann.id },
      create: {
        leagueId, userId: lg.userId, message: body.slice(0, 100_000), type: 'host_announcement',
        zombieWeeklyAnnouncementId: ann.id,
        metadata: toPrismaJsonInput({
          senderIsHost: true, contentType: 'host_announcement', isPinned: true,
          zombieWeeklyUpdate: true, week,
          ...(report ? { outbreakReport: report } : {}),
        }),
      },
      update: {},
    })
    await pinOutbreakReport(tx, { leagueId, userId: lg.userId, messageId: message.id, week })
    await tx.zombieAnnouncement.update({ where: { id: ann.id }, data: { isPosted: true, postedAt: new Date() } })
  })

  if (z.universeId) await postUniverseWeeklySummary(z.universeId, week).catch(() => {})

  if (draft.meta.hordeSize - draft.meta.prevHordeSize >= 2) {
    const surv = await prisma.zombieLeagueTeam.count({ where: { leagueId, status: 'Survivor' } })
    const primaryUserId = z.commissionerId ??
      (await prisma.roster.findFirst({ where: { leagueId }, select: { platformUserId: true } }))?.platformUserId ?? leagueId
    await queueAnimation(leagueId, week, 'horde_grows', primaryUserId, {
      hordeSize: draft.meta.hordeSize, survivorCount: surv,
    }).catch(() => {})
  }
}

/** Retry delivery for the most recently settled week. */
export async function scheduleWeeklyUpdate(leagueId: string): Promise<void> {
  const z = await prisma.zombieLeague.findUnique({ where: { leagueId } })
  if (z?.correctionHoldFromWeek != null) return
  if (!z) return

  /*
   * 🛑 THE LATEST RESOLVED WEEK, NOT `currentWeek`. Resolution advances `currentWeek` to the week it
   * opens (#1240), so the week `currentWeek` names has not been played yet and never has a complete
   * resolution — this returned before posting, every week, for every league with a set post time.
   */
  const latest = await prisma.zombieWeeklyResolution.findFirst({
    where: { zombieLeagueId: z.id, status: 'complete', requiresStatCorrection: false },
    orderBy: { week: 'desc' },
    select: { week: true },
  })
  if (!latest) return
  const week = latest.week

  const dup = await prisma.zombieAnnouncement.findFirst({
    where: { zombieLeagueId: z.id, week, type: 'weekly_update', isPosted: true },
  })
  if (dup) return

  const draft = await buildWeeklyUpdate(leagueId, week)
  await postWeeklyUpdate(leagueId, week, draft)
}

/** After resolution: publish immediately, or queue for explicitly configured review. */
export async function tryPostWeeklyUpdateAfterResolution(
  leagueId: string,
  week: number,
  zombieLeagueId: string,
): Promise<void> {
  const z = await prisma.zombieLeague.findUnique({ where: { id: zombieLeagueId } })
  if (!z || z.correctionHoldFromWeek != null) return
  const result = await getResolutionForWeek(zombieLeagueId, week)
  if (result?.status !== 'complete' || result.requiresStatCorrection) return

  const dup = await prisma.zombieAnnouncement.findFirst({
    where: { zombieLeagueId, week, type: 'weekly_update', isPosted: true },
  })
  if (dup) return

  const draft = await buildWeeklyUpdate(leagueId, week)
  await postWeeklyUpdate(leagueId, week, draft)
}

/**
 * One universe-level line per league for the universe hub, written once per universe and week
 * (idempotency key) and refreshed as each league's report lands. Never mentions money.
 */
export async function postUniverseWeeklySummary(universeId: string, week: number): Promise<void> {
  const leagues = await prisma.zombieLeague.findMany({
    where: { universeId },
    include: { teams: { select: { status: true } }, level: true },
  })
  if (!leagues?.length) return
  const lines = leagues.map(l => {
    const survivors = l.teams.filter(t => t.status === 'Survivor' || t.status.toLowerCase().includes('revived')).length
    const zombies = l.teams.filter(t => t.status === 'Zombie').length
    const ended = l.hordeTakeoverWeek != null || l.status === 'outbreak_complete' || l.status === 'concluded'
    return `${l.level?.tierLabel ?? l.level?.name ?? 'League'} · ${l.name}: ${survivors} Survivors / ${zombies} Zombies${ended ? ' · Outbreak complete' : ''}`
  })
  const survivorsTotal = leagues.reduce((n, l) => n + l.teams.filter(t => t.status === 'Survivor' || t.status.toLowerCase().includes('revived')).length, 0)
  const zombiesTotal = leagues.reduce((n, l) => n + l.teams.filter(t => t.status === 'Zombie').length, 0)
  const content = [`🌍 Universe Outbreak Report — Week ${week}`, `${survivorsTotal} Survivors vs ${zombiesTotal} Zombies across ${leagues.length} leagues`, ...lines].join('\n')
  const season = leagues[0]?.season ?? new Date().getFullYear()
  const key = `zombie-universe-weekly:${universeId}:${season}:${week}`
  const anchor = leagues[0]!
  await prisma.zombieAnnouncement.upsert({
    where: { idempotencyKey: key },
    create: { zombieLeagueId: anchor.id, universeId, week, type: 'universe_weekly_summary', title: `Week ${week} — Universe Outbreak Report`,
      content, isPublic: true, isPosted: true, postedAt: new Date(), idempotencyKey: key },
    update: { content },
  })
}
