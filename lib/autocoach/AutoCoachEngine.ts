import 'server-only'

// AutoCoach: AI lineup guardian for AF Pro subscribers.
// Runs PREGAME ONLY — once any game in a slate starts, no swaps are made.
// Does NOT apply to Best Ball leagues.

import type { LeagueSport, Prisma } from '@prisma/client'

import { prisma } from '@/lib/prisma'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { getStarterSlotLabels } from '@/lib/league/rosterSlots'
import {
  buildPlayerDataFromSections,
  getNormalizedLineupSections,
  type RosterSectionKey,
} from '@/lib/roster/LineupTemplateValidation'
import { BESTBALL_VARIANTS, isBestBallLeague } from '@/lib/autocoach/bestBallShared'
import { isBestBallLeagueRow } from '@/lib/core-app/leagueBestBall'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import { EntitlementResolver } from '@/lib/subscription/EntitlementResolver'
import { autoCoachSkipReason, parseAutoCoachUserPreferences } from '@/lib/autocoach/autoCoachPreferences'
import { getPlayerGameLockStateForAutoCoach } from '@/lib/autocoach/playerGameLock'
import { pickBestBenchReplacementForAutoCoach } from '@/lib/autocoach/pickBestBenchReplacement'
import { getServerNowUTC } from '@/lib/time-engine/serverClock'
import type { AutoCoachSwapResult } from '@/lib/autocoach/types'
import { findSportsPlayerByLeagueId, findSportsPlayersByLeagueIds } from '@/lib/player-identity/findSportsPlayerByLeagueId'
import { readAiSwapPreference } from '@/lib/lineup-automation/aiSwapPolicy'

export { BESTBALL_VARIANTS, isBestBallLeague }

/** Canonical inactive tokens that trigger AutoCoach (aligned with status intelligence worker). */
export const AUTOCOACH_SWAP_STATUSES = new Set([
  'OUT',
  'IR',
  'INJURED_RESERVE',
  'INACTIVE',
  'SCRATCHED',
  'SCRATCH',
  'DNP',
  'DL',
  'IL',
  'COVID',
  'SUSPENDED',
  'RULED_OUT',
  'INJURED',
  'PUP',
  'NFI',
  'PHYSICALLY_UNABLE_TO_PERFORM',
  'RESERVE',
  'G_LEAGUE',
  'TWO_WAY',
  'BEREAVEMENT',
  'PATERNITY',
  'RESTRICTED',
  '60_DAY_IL',
  '10_DAY_IL',
  'LTIR',
  'SB',
  'NRSE',
  'NOT_ROSTER_ELIGIBLE',
  'DISMISSED',
  'ACADEMIC',
  'RED_CARD_SUSPENSION',
  'INTERNATIONAL_DUTY',
])

/** User-managed / game-time — never auto-swap on these. */
export const AUTOCOACH_UNCERTAIN_STATUSES = new Set([
  'QUESTIONABLE',
  'DOUBTFUL',
  'PROBABLE',
  'GTD',
  'GAME_TIME_DECISION',
  'DAY_TO_DAY',
  'GAME_TIME',
  'GAMETIME',
])

export function normalizeStatusToken(status: string): string {
  return status.toUpperCase().replace(/\s+/g, '_')
}

export function isUncertainStatusForSwap(status: string): boolean {
  const t = normalizeStatusToken(status)
  if (AUTOCOACH_UNCERTAIN_STATUSES.has(t)) return true
  const lower = status.toLowerCase()
  if (
    /questionable|doubtful|probable|game\s*-?\s*time|gtd|day\s*-?\s*to\s*-?\s*day|game\s*time\s*decision/i.test(
      lower
    )
  ) {
    return true
  }
  return false
}

export function isSwapEligibleStatus(status: string): boolean {
  if (!status?.trim()) return false
  if (isUncertainStatusForSwap(status)) return false
  return AUTOCOACH_SWAP_STATUSES.has(normalizeStatusToken(status))
}

function leagueSportToPlayerSport(sport: LeagueSport): string {
  return String(sport)
}

function positionFitsSlot(slotLabel: string, playerPos: string): boolean {
  const slot = slotLabel.replace(/[0-9]/g, '').toUpperCase()
  const p = playerPos.toUpperCase()
  if (slot.includes('SUPER') && slot.includes('FLEX')) {
    return ['QB', 'RB', 'WR', 'TE'].includes(p)
  }
  if (slot === 'FLEX' || slot === 'FLX' || (slot.includes('FLEX') && !slot.includes('SUPER'))) {
    return ['RB', 'WR', 'TE'].includes(p)
  }
  if (slot === 'DST' || slot === 'DEF') return p === 'DEF' || p === 'DST'
  return slot === p
}

async function enqueueSwapNotification(
  userId: string,
  leagueId: string,
  leagueName: string,
  playerOutName: string,
  playerInName: string,
  status: string,
  swapLogId: string
): Promise<void> {
  // Straight to the dispatcher: the BullMQ notifications queue has no worker in production
  // (lib/integrity/runIntegrityJob.ts), so a queued swap alert never reached the manager.
  try {
    await dispatchNotification({
      userIds: [userId],
      category: 'autocoach',
      type: 'autocoach_swap',
      title: '⚡ Chimmy Auto Start/Sit Protection',
      body: `${playerOutName} (${status}) → ${playerInName} · ${leagueName}`,
      severity: 'low',
      leagueId,
      actionHref: `/league/${leagueId}?tab=team`,
      actionLabel: 'View lineup',
      meta: { leagueId, swapLogId },
    })
  } catch (e) {
    console.warn('[AutoCoachEngine] enqueueSwapNotification failed:', e)
  }
}

/**
 * The sections after an AutoCoach swap: `playerIn` (bench) takes `playerOut`'s starter row, and
 * `playerOut` goes to the bench in his place. Throws when either is not where the swap expects.
 */
export function buildAutoCoachSwapSections(
  sections: Record<RosterSectionKey, Array<Record<string, unknown>>>,
  playerOut: { id: string },
  playerIn: { id: string; position: string },
): Record<RosterSectionKey, Array<Record<string, unknown>>> {
  const si = sections.starters.findIndex((p) => String(p.id) === playerOut.id)
  if (si < 0) {
    throw new Error('Player to remove not in starters')
  }
  const bi = sections.bench.findIndex((p) => String(p.id) === playerIn.id)
  if (bi < 0) {
    throw new Error('Replacement not on bench')
  }

  const next: Record<RosterSectionKey, Array<Record<string, unknown>>> = {
    starters: [...sections.starters],
    bench: [...sections.bench],
    ir: [...sections.ir],
    taxi: [...sections.taxi],
    devy: [...sections.devy],
  }

  const outRow = next.starters[si]!
  const inRow = next.bench[bi]!
  // The incoming player takes the outgoing starter's lineup slot (lib/league/lineupSlotPositions.ts),
  // so a swap in FLEX stays in FLEX; buildPlayerDataFromSections strips it from the benched row.
  const incoming: Record<string, unknown> = { ...inRow, position: String(inRow.position ?? playerIn.position) }
  if (outRow.slotIndex !== undefined) incoming.slotIndex = outRow.slotIndex
  else delete incoming.slotIndex
  next.starters[si] = incoming
  next.bench[bi] = { ...outRow, position: String(outRow.position ?? playerOut.id) }

  return next
}

export async function executeAutoCoachSwap(
  rosterId: string,
  userId: string,
  leagueId: string,
  leagueName: string,
  slotPosition: string,
  playerOut: { id: string; name: string; status: string },
  playerIn: { id: string; name: string; position: string },
  statusSource: string,
  gameStartsAt: Date | null,
  detectedAt: Date,
  decisionMeta?: {
    confidence: number
    expectedPointsDelta: number | null
    decisionNotes: string | null
    statusFreshnessAt: Date | null
    preferenceInfluenced: boolean
    decisionEngine: string
  },
): Promise<AutoCoachSwapResult> {
  const roster = await prisma.roster.findUnique({
    where: { id: rosterId },
    select: { playerData: true, leagueId: true },
  })
  if (!roster || roster.leagueId !== leagueId) {
    throw new Error('Roster not found')
  }

  const next = buildAutoCoachSwapSections(getNormalizedLineupSections(roster.playerData), playerOut, playerIn)

  const nextPlayerData = buildPlayerDataFromSections(roster.playerData, next)

  const decidedAt = getServerNowUTC()
  const swapLog = await prisma.autoCoachSwapLog.create({
    data: {
      userId,
      leagueId,
      rosterId,
      slotPosition,
      playerOutId: playerOut.id,
      playerOutName: playerOut.name,
      playerOutStatus: playerOut.status,
      playerInId: playerIn.id,
      playerInName: playerIn.name,
      playerInPosition: playerIn.position,
      statusSource,
      statusDetectedAt: detectedAt,
      gameStartsAt,
      wasPreGame: true,
      confidence: decisionMeta?.confidence,
      expectedPointsDelta: decisionMeta?.expectedPointsDelta ?? undefined,
      decisionNotes: decisionMeta?.decisionNotes ?? undefined,
      statusFreshnessAt: decisionMeta?.statusFreshnessAt ?? undefined,
      serverDecidedAt: decidedAt,
      preferenceInfluenced: decisionMeta?.preferenceInfluenced ?? false,
      decisionEngine: decisionMeta?.decisionEngine ?? 'start_sit_projection_v1',
    },
  })

  await prisma.roster.update({
    where: { id: rosterId },
    data: { playerData: nextPlayerData as object },
  })

  await prisma.autoCoachSetting.update({
    where: { userId_leagueId: { userId, leagueId } },
    data: {
      lastSwapAt: new Date(),
      totalSwapsMade: { increment: 1 },
    },
  })

  await enqueueSwapNotification(
    userId,
    leagueId,
    leagueName,
    playerOut.name,
    playerIn.name,
    playerOut.status,
    swapLog.id
  )

  return {
    rosterId,
    userId,
    leagueId,
    slotPosition,
    playerOutId: playerOut.id,
    playerOutName: playerOut.name,
    playerInId: playerIn.id,
    playerInName: playerIn.name,
    swapLogId: swapLog.id,
  }
}

export async function runAutoCoachForLeague(leagueId: string): Promise<AutoCoachSwapResult[]> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      id: true,
      name: true,
      sport: true,
      season: true,
      settings: true,
      leagueVariant: true,
      bestBallMode: true,
      leagueType: true,
      autoCoachEnabled: true,
      platform: true,
      starters: true,
    },
  })

  if (!league) return []

  // Native automation uses explicit owner backups and the transactional lineup engine.
  if (resolveWriteAuthority(league) === 'NATIVE') {
    await (await import('@/lib/core-app/nativeAutoSubs')).runNativeAutoSubsForLeague(leagueId)
    return []
  }

  // The full test: an import carries best ball in `settings.best_ball`, not the columns (leagueBestBall.ts).
  if (isBestBallLeagueRow(league)) {
    return []
  }

  if (league.autoCoachEnabled === false) {
    return []
  }

  const sport = leagueSportToPlayerSport(league.sport)

  const settingsRows = await prisma.autoCoachSetting.findMany({
    where: {
      leagueId,
      enabled: true,
      blockedByCommissioner: false,
    },
  })

  const resolver = new EntitlementResolver()
  const results: AutoCoachSwapResult[] = []

  const rosterPositions = Array.isArray(league.starters) ? (league.starters as string[]) : []
  const slotLabels = getStarterSlotLabels(rosterPositions)

  for (const setting of settingsRows) {
    const profile = await prisma.userProfile.findUnique({
      where: { userId: setting.userId },
      select: { autoCoachGlobalEnabled: true, autoCoachPreferences: true },
    })
    if (profile?.autoCoachGlobalEnabled === false) continue
    // AI swap is off until the subscriber turns it on (lib/lineup-automation/aiSwapPolicy.ts).
    if (!(await readAiSwapPreference(setting.userId)).on) continue

    const prefs = parseAutoCoachUserPreferences(profile?.autoCoachPreferences ?? null)

    const ent = await resolver.resolveForUser(setting.userId, 'pro_autocoach')
    if (!ent.hasAccess) continue

    const rosterFound = await prisma.roster.findFirst({
      where: { leagueId, platformUserId: setting.userId },
      select: { id: true, playerData: true },
    })
    if (!rosterFound) continue
    let workingRoster = rosterFound

    await prisma.autoCoachSetting.update({
      where: { userId_leagueId: { userId: setting.userId, leagueId } },
      data: { lastRunAt: new Date() },
    })

    for (let pass = 0; pass < 16; pass++) {
      const sections = getNormalizedLineupSections(workingRoster.playerData)
      const starters = sections.starters
      const bench = sections.bench
      const starterIds = starters.map((s) => String(s.id))
      if (starterIds.length === 0) break

      /*
       * ⚠ THESE ARE ROSTER IDS, SO THEY ARE SLEEPER IDS, AND THIS DECIDES WHO GETS BENCHED.
       * Matched against `externalId` they hit Rolling Insights rows for other players — 42,032
       * bare ids collide with a Sleeper id and 42,031 are a different person. The row carries
       * `status`, so a collision benched a healthy starter on a stranger's injury. The map is
       * keyed by the roster id, which is what the swap logic below reads it back with.
       */
      const statusById = await findSportsPlayersByLeagueIds(sport, starterIds)

      let swapped = false
      for (let i = 0; i < starters.length; i++) {
        const st = starters[i]!
        const pid = String(st.id)
        const row = statusById.get(pid)
        const rawStatus = row?.status ?? ''
        if (!rawStatus || !isSwapEligibleStatus(rawStatus)) continue

        // The user's own "leave him alone" — an excluded player, or a position they switched off.
        if (autoCoachSkipReason({ id: pid, position: String(row?.position ?? st.position ?? '') }, prefs)) continue

        const lock = await getPlayerGameLockStateForAutoCoach({
          sport,
          teamAbbr: row?.team,
          leagueSeason: league.season,
          leagueSettings: league.settings,
        })
        if (lock.lockedBecauseGameStarted) continue

        const slotPos = slotLabels[i] ?? String(st.position ?? 'FLEX')

        const benchCandidates = bench.filter((b) => {
          const bid = String(b.id)
          if (starterIds.includes(bid)) return false
          const pos = String(b.position ?? '')
          if (!positionFitsSlot(slotPos, pos)) return false
          return true
        })

        const eligibleBench: { id: string; name: string; position: string }[] = []
        for (const b of benchCandidates) {
          const bid = String(b.id)
          // Same Sleeper-id hazard as the starter read above: a collision here would call a
          // healthy bench player unavailable and skip him as a replacement.
          const pRow = await findSportsPlayerByLeagueId(sport, bid)
          const stB = pRow?.status ?? ''
          if (stB && isSwapEligibleStatus(stB)) continue
          // An excluded player is the user's to move, in either direction.
          if (autoCoachSkipReason({ id: bid }, prefs) === 'excluded') continue
          /*
           * 🛑 A BENCH PLAYER WHOSE GAME HAS STARTED CANNOT COME IN (owner's rule 2026-11-23, every sport).
           * Only the outgoing starter's game was checked, so in an imported league a Sunday swap could bring
           * in a bench player who already played on Thursday.
           */
          const benchLock = await getPlayerGameLockStateForAutoCoach({
            sport,
            teamAbbr: pRow?.team,
            leagueSeason: league.season,
            leagueSettings: league.settings,
          })
          if (benchLock.lockedBecauseGameStarted) continue

          eligibleBench.push({
            id: bid,
            name: pRow?.name ?? String(b.id),
            position: String(pRow?.position ?? b.position ?? 'UNK'),
          })
        }

        if (eligibleBench.length === 0) continue

        const ranked = await pickBestBenchReplacementForAutoCoach({
          userId: setting.userId,
          leagueId,
          sport,
          playerOut: {
            id: pid,
            name: row?.name ?? pid,
            position: String(row?.position ?? st.position ?? 'UNK'),
          },
          benchCandidates: eligibleBench,
        })

        const pick = ranked.pick
        if (!pick) continue

        const swap = await executeAutoCoachSwap(
          workingRoster.id,
          setting.userId,
          leagueId,
          league.name ?? 'League',
          slotPos,
          { id: pid, name: row?.name ?? pid, status: rawStatus },
          { id: pick.id, name: pick.name, position: pick.position },
          'sports_player_db',
          lock.nextKickoffUtc,
          row?.updatedAt ?? new Date(),
          {
            confidence: ranked.confidence,
            expectedPointsDelta: ranked.expectedPointsDelta,
            decisionNotes: [
              ranked.decisionNotes,
              lock.scheduleKnown ? `lock:${lock.reason}` : 'lock:schedule_missing_used_status_only',
            ]
              .filter(Boolean)
              .join(' · '),
            statusFreshnessAt: row?.updatedAt ?? null,
            preferenceInfluenced: Boolean(prefs.learnTendencies),
            decisionEngine: 'start_sit_projection_v1',
          },
        )
        results.push(swap)
        swapped = true

        const fresh: { id: string; playerData: Prisma.JsonValue } | null = await prisma.roster.findUnique({
          where: { id: workingRoster.id },
          select: { id: true, playerData: true },
        })
        if (fresh) workingRoster = fresh
        break
      }
      if (!swapped) break
    }
  }

  return results
}
