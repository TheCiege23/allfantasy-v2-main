import 'server-only'

/**
 * Reads the Guilly state the attention signals word (lib/decision-os/guillotineSignals.ts), for one manager across
 * their leagues. Only leagues whose chop runs here: an imported league's chop, tiebreaks and claims are its own
 * platform's.
 *
 * Read-only and never throws: a league that fails to read contributes nothing. A manager with no Guilly league pays one
 * query.
 */
import { prisma } from '@/lib/prisma'
import { deriveGuillotineSignals, type GuillotineSignalInputs } from '@/lib/decision-os/guillotineSignals'
import type { DecisionOsAttentionSignal } from '@/lib/decision-os/attentionSignals'
import { readChopAuctionRule, startIfDue } from './chopAuction'
import { loadLatestChopAuction } from './chopAuctionRun'
import { loadChopWatch } from './chopWatchLoad'
import { COMMISSIONER_TIEBREAKS_KEY, waitingChopTiebreak } from './commissionerTiebreak'
import { commissionerUserIds } from './commissionerTiebreakStore'
import { readGuillotineBestBall } from './guillotineBestBall'
import { findViewerRosterId, resolveGuillotineLiveWeek } from './guillotineCurrentWeek'
import { getGuillotineConfig } from './GuillotineLeagueConfig'
import { isNativeGuillotineLeague } from './nativeGuillotineScreens'
import { readGuillotineMode } from './wipeout'

type LeagueRow = { id: string; userId: string; language: string | null; settings: unknown }

export async function loadGuillotineFormatSignals(args: {
  userId: string
  leagueIds: readonly string[]
  now: Date
  /** False leaves the chop line out, for a screen that already shows it; it is the one part that scores the league. */
  chopLine?: boolean
}): Promise<DecisionOsAttentionSignal[]> {
  if (!args.leagueIds.length) return []
  try {
    const rows = await prisma.league.findMany({
      where: { id: { in: [...args.leagueIds] }, OR: [{ guillotineMode: true }, { leagueVariant: 'guillotine' }, { leagueType: 'guillotine' }] },
      select: { id: true, userId: true, language: true, settings: true, platform: true, leagueType: true, leagueVariant: true, guillotineMode: true },
    })
    const signals = await Promise.all(rows.filter(isNativeGuillotineLeague).map((league) => signalsForLeague(league, args).catch(() => [])))
    return signals.flat()
  } catch (error) {
    console.warn('[decision-os] the Guilly signals failed', error instanceof Error ? error.message : error)
    return []
  }
}

async function signalsForLeague(league: LeagueRow, args: { userId: string; now: Date; chopLine?: boolean }): Promise<DecisionOsAttentionSignal[]> {
  const [tiebreak, mine] = await Promise.all([
    viewerTiebreak(league, args).catch(() => null),
    viewerTeam(league, args).catch(() => null),
  ])
  return deriveGuillotineSignals({
    leagueId: league.id,
    now: args.now,
    chopLine: mine?.chopLine ?? null,
    bestBall: readGuillotineBestBall(league.settings),
    wipeout: readGuillotineMode(league.settings) === 'wipeout',
    tiebreak,
    auction: mine?.auction ?? null,
    language: league.language,
  })
}

/** A tied chop waiting on the commissioner, when the viewer is one. The season is read only when a tie was ever held. */
async function viewerTiebreak(league: LeagueRow, args: { userId: string; now: Date }): Promise<GuillotineSignalInputs['tiebreak']> {
  if (!(league.settings as Record<string, unknown> | null)?.[COMMISSIONER_TIEBREAKS_KEY]) return null
  const season = await prisma.redraftSeason.findFirst({ where: { leagueId: league.id }, orderBy: { season: 'desc' }, select: { season: true } })
  const waiting = season ? waitingChopTiebreak(league.settings, season.season, args.now) : null
  if (!waiting) return null
  return (await commissionerUserIds(league.id, league.userId)).includes(args.userId) ? waiting : null
}

/** What a team still in the league can act on. A chopped team, or a commissioner who does not play, has neither. */
async function viewerTeam(
  league: LeagueRow,
  args: { userId: string; now: Date; chopLine?: boolean },
): Promise<Pick<GuillotineSignalInputs, 'chopLine' | 'auction'> | null> {
  const wantsAuction = readChopAuctionRule(league.settings).enabled
  if (args.chopLine === false && !wantsAuction) return null
  const rosterId = await findViewerRosterId(league.id, args.userId)
  if (!rosterId) return null
  const chopped = await prisma.guillotineRosterState.findFirst({ where: { leagueId: league.id, rosterId, choppedAt: { not: null } }, select: { rosterId: true } })
  if (chopped) return null
  const [chopLine, auction] = await Promise.all([
    args.chopLine === false ? null : viewerChopLine(league.id, rosterId).catch(() => null),
    wantsAuction ? openAuction(league.id, args.now).catch(() => null) : null,
  ])
  return { chopLine, auction }
}

/** Chop Watch only: the engine's fallback tiers are last week's season totals, which are not a warning about this week. */
async function viewerChopLine(leagueId: string, rosterId: string): Promise<GuillotineSignalInputs['chopLine']> {
  const config = await getGuillotineConfig(leagueId)
  const watch = await loadChopWatch(leagueId, await resolveGuillotineLiveWeek(leagueId, config))
  const row = watch?.dangerTiers.find((t) => t.rosterId === rosterId)
  return watch && row ? { week: watch.week, tier: row.tier, pointsFromChopZone: row.pointsFromChopZone } : null
}

async function openAuction(leagueId: string, now: Date): Promise<GuillotineSignalInputs['auction']> {
  const latest = await loadLatestChopAuction(leagueId)
  if (!latest) return null
  // The clock moves on ticks, so an auction past its start can still be stored as scheduled.
  const state = startIfDue(latest.state, now)
  if (state.status === 'done') return null
  return {
    week: state.week,
    status: state.status,
    startsAt: state.startsAt,
    left: state.lots.filter((l) => l.status === 'upcoming' || l.status === 'open').length,
    total: state.lots.length,
  }
}
