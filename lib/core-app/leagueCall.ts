import { kickoffClock } from './lineupLock'
import { lineupFixLink, type PlatformLink } from './platformLinks'
import type { LeagueImpact, ReplacementOption } from './playerImpact'
import { playerLock, type Kickoffs } from './swapLegality'
import type { MoveTone } from './playerMoves'
import { isRuledOut } from './injuryStatus'
import { normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { statusKind } from '@/lib/player-page/standing'
import { messagesFor } from '@/lib/i18n/messages'
import { leagueCallsMessages } from './messages/leagueCalls'

/**
 * One start/sit call per league for the player on the card (Phase 3, 2026-09-27).
 *
 * 🛑 COMPUTED, NEVER GENERATED. Every call is arithmetic over numbers already on the card — both
 * sides scored under THAT league's scoring (playerImpact.ts), his designation, and the week's
 * kickoffs — and `why` names them, so a reader can check it. "Ask Chimmy" is the separate, paid
 * conversation; this is the free answer it starts from.
 *
 * The calls, in order:
 *   locked  — his game (or the swap partner's) has kicked off: nothing can move.
 *   sit     — he starts and is ruled out, or a movable bench player out-scores him here.
 *   start   — he is on your bench and out-scores the starter he would replace here.
 *   hold    — the lineup is already right, as far as the numbers go.
 *
 * Client-safe: pure, no prisma.
 */

export type LeagueCallKind = 'sit' | 'start' | 'hold' | 'locked'

export type LeagueCall = {
  leagueId: string
  leagueName: string
  platform: string
  kind: LeagueCallKind
  tone: MoveTone | 'none'
  headline: string
  why: string
  /** The swap that makes the call, when one exists: who comes in and who goes out (Sleeper ids). */
  swap: { startId: string; startName: string; benchId: string; benchName: string } | null
  /**
   * Where to make the change: the platform's VERIFIED lineup screen, or a native league's in-app
   * editor (platformLinks.lineupFixLink) — null when neither exists (MFL / Fantrax / Fleaflicker).
   */
  fix?: PlatformLink | null
  /** Set when AllFantasy sets this lineup: the roster "Swap now" changes (LeagueImpact.swapRosterId). */
  swapRosterId?: string | null
}

/**
 * The call asks for a swap that can be made right here. A questionable hold carries a swap too, but its
 * advice is to keep him in, so it offers no button that says otherwise.
 */
export function canSwapNow(call: LeagueCall): boolean {
  return Boolean(call.swapRosterId && call.swap && (call.kind === 'sit' || call.kind === 'start'))
}

function fmt(n: number): string {
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}`
}

/**
 * When his club's inactive list lands — 90 minutes before its kickoff, the NFL's rule — as an ET
 * clock ("Sun 11:30a ET"), or null when his kickoff is not on file.
 */
export function inactiveListClock(team: string | null, kickoffs: Kickoffs): string | null {
  const club = normalizeTeamAbbrev(team)
  const kickoff = club ? kickoffs[club] : null
  if (!kickoff) return null
  const t = new Date(kickoff).getTime()
  return Number.isFinite(t) ? kickoffClock(new Date(t - 90 * 60_000).toISOString()) : null
}

/** AllFantasy's own lock, in words. */
const LOCKED_WHY = {
  day: 'His game has started — nothing can move now.',
  week: 'His first game this week has started, so he is locked until next week.',
  league: 'Lineups are locked in this league right now.',
} as const

/**
 * He will not play, so he is nobody's replacement. Read with the shared rules: a word list of its own here knew
 * "Suspended" but not the feed's "Suspension", nor "60-day IL" or "PUP".
 */
function willNotPlay(status: string | null | undefined): boolean {
  return isRuledOut(status) || ['out', 'ir', 'suspended', 'doubtful'].includes(statusKind(status))
}

/** The best bench player who can come in now: BENCH only (IR/taxi cannot start directly), not locked, not himself hurt. */
function bestMovable(options: readonly ReplacementOption[], kickoffs: Kickoffs, nowIso: string): ReplacementOption | null {
  const movable = options.filter((o) => o.from === 'BENCH' && !playerLock(o.team, kickoffs, nowIso).locked && !willNotPlay(o.injuryStatus))
  if (movable.length === 0) return null
  return [...movable].sort((a, b) => (b.afPoints ?? -Infinity) - (a.afPoints ?? -Infinity))[0] ?? null
}

export function leagueCall(args: {
  impact: LeagueImpact
  player: { sleeperId: string; name: string; team: string | null }
  /** His readiness tone from the injury feed: 'bad' = ruled out. */
  readinessTone: MoveTone | null
  kickoffs: Kickoffs
  nowIso: string
  /**
   * What the kickoffs cannot say: his game is on now in a sport whose rows carry no week (`live`), or he has
   * none this week (`idle`: a bye, or no club). Left out, the call is what it was.
   */
  gameState?: 'live' | 'idle' | null
  /** The report says "doubtful". He comes out like a man who is ruled out, but he is not called that. */
  doubtful?: boolean
}): LeagueCall {
  const { impact, player, kickoffs, nowIso } = args
  const idle = args.gameState === 'idle'
  const readinessTone = idle ? 'bad' : args.readinessTone
  /** Why he cannot be in a lineup. An injury is said first: it outlasts a bye. */
  const gone = idle && args.readinessTone !== 'bad' ? 'He has no game this week' : args.doubtful ? 'He is doubtful' : 'He is ruled out'
  const base = {
    leagueId: impact.leagueId,
    leagueName: impact.leagueName,
    platform: impact.platform,
    swapRosterId: impact.swapRosterId ?? null,
    fix: lineupFixLink({
      id: impact.leagueId,
      platform: impact.platform,
      sport: impact.sport,
      platformLeagueId: impact.platformLeagueId,
      season: impact.season,
      name: impact.leagueName,
      teamId: impact.teamExternalId,
    }),
  }
  const lock = playerLock(player.team, kickoffs, nowIso)
  if (lock.locked) {
    return { ...base, kind: 'locked', tone: 'none', headline: 'Locked', why: `His game ${lock.label} — nothing can move now.`, swap: null }
  }
  if (args.gameState === 'live') {
    return { ...base, kind: 'locked', tone: 'none', headline: 'Locked', why: 'His game has started — nothing can move now.', swap: null }
  }
  if (impact.locked) {
    return { ...base, kind: 'locked', tone: 'none', headline: 'Locked', why: LOCKED_WHY[impact.locked], swap: null }
  }

  if (impact.isStarting) {
    const options = impact.replacements.available ? impact.replacements.data : []
    const best = bestMovable(options, kickoffs, nowIso)
    if (readinessTone === 'bad') {
      return best
        ? {
            ...base,
            kind: 'sit',
            tone: 'bad',
            headline: `Sit him — start ${best.name}`,
            why: `${gone}. ${best.name} is your best bench option here${best.afPoints != null ? ` (${best.afPoints.toFixed(1)} projected under this league's scoring)` : ''}.`,
            swap: { startId: best.playerId, startName: best.name, benchId: player.sleeperId, benchName: player.name },
          }
        : { ...base, kind: 'sit', tone: 'bad', headline: 'Sit him', why: `${gone}, and no bench player here can come in for him now.`, swap: null }
    }
    if (best && best.delta != null && best.delta > 0) {
      return {
        ...base,
        kind: 'sit',
        tone: 'warn',
        headline: `Start ${best.name} instead`,
        why: impact.idle
          ? `${impact.idle === 'day' ? 'He has no game today' : 'He has no game this week'}. ${best.name} projects ${(best.afPoints ?? best.delta).toFixed(1)} under this league's scoring.`
          : `${best.name} projects ${fmt(best.delta)} over him under this league's scoring.`,
        swap: { startId: best.playerId, startName: best.name, benchId: player.sleeperId, benchName: player.name },
      }
    }
    /*
     * ⚠ THE GAME-DAY CASE: QUESTIONABLE, AND NOBODY IS CLEARLY BETTER. "Keep him in" alone leaves the
     * manager to rediscover the plan at 11:30. So the call names the fallback — the best bench player
     * who can still come in — and WHEN the question is answered: the inactive list lands about 90
     * minutes before HIS kickoff. The swap is carried so Ask Chimmy starts
     * from the contingency, not from scratch.
     */
    if (readinessTone === 'warn') {
      const inactivesAt = inactiveListClock(player.team, kickoffs)
      const when = inactivesAt ? ` Inactives are announced around ${inactivesAt}.` : ''
      return best
        ? {
            ...base,
            kind: 'hold',
            tone: 'warn',
            headline: `Keep him in — have ${best.name} ready`,
            why: `He is questionable and nobody on your bench out-projects him here. If he is ruled out, start ${best.name}.${when}`,
            swap: { startId: best.playerId, startName: best.name, benchId: player.sleeperId, benchName: player.name },
          }
        : { ...base, kind: 'hold', tone: 'warn', headline: 'Keep him in — no backup', why: `He is questionable and no bench player here can come in for him.${when}`, swap: null }
    }
    return { ...base, kind: 'hold', tone: 'good', headline: 'Keep him in', why: 'Nobody on your bench out-projects him here.', swap: null }
  }

  const so = impact.startOver
  if (so && so.delta > 0 && readinessTone !== 'bad') {
    const partnerLocked = playerLock(so.team, kickoffs, nowIso)
    if (partnerLocked.locked) {
      return { ...base, kind: 'locked', tone: 'none', headline: 'Locked', why: `He would replace ${so.name}, whose game ${partnerLocked.label}.`, swap: null }
    }
    return {
      ...base,
      kind: 'start',
      tone: 'good',
      headline: `Start him over ${so.name}`,
      why: `He projects ${fmt(so.delta)} over ${so.name}${so.slot ? ` at ${so.slot}` : ''} under this league's scoring.`,
      swap: { startId: player.sleeperId, startName: player.name, benchId: so.playerId, benchName: so.name },
    }
  }
  return { ...base, kind: 'hold', tone: 'none', headline: 'Bench is right', why: readinessTone === 'bad' ? `${gone}.` : 'He does not out-project a starter here.', swap: null }
}

/**
 * The prefilled question for "Ask Chimmy" — names the league, the player and the call, so the answer starts where the card left off.
 * In the reader's language: it lands in the composer, where he reads it before sending.
 */
export function chimmyAsk(call: LeagueCall, playerName: string, language: string = 'en'): string {
  const m = messagesFor(leagueCallsMessages, language)
  if (call.kind === 'hold' && call.swap) return m.askHold(call.leagueName, playerName, call.swap.startName)
  return call.swap
    ? call.kind === 'start'
      ? m.askStart(call.leagueName, playerName, call.swap.benchName)
      : m.askBench(call.leagueName, playerName, call.swap.startName)
    : m.askOpen(call.leagueName, playerName)
}
