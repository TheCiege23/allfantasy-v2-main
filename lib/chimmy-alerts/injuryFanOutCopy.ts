/**
 * The injury fan-out: ONE message per injured player, naming every league where he starts, the
 * backup to bring in there, and where to fix it — instead of one alert per (player, league) with
 * only the most urgent sent.
 *
 * ⚠ WHY GROUP BY PLAYER. The sweep already dedupes per player + designation + day
 * (sweepAudience.injuredStarterDedupeKey), so a manager starting one ruled-out receiver in three
 * leagues heard about ONE league and never the other two — the key said "sent". The fan-out keeps
 * that key and makes the one message cover every league it stands for.
 *
 * Pure, client-safe. The per-league facts (backup, fix link) come from injuryFanOut.ts; the words come
 * from injuryAlertMessages.ts, in the manager's own language (English when none is given).
 */

import { messagesFor } from '@/lib/i18n/messages'
import { injuryAlertMessages } from './injuryAlertMessages'

export type FanOutAlert = {
  title: string
  message: string
  leagueId?: string | null
  urgencySignal: number
  metadata?: Record<string, unknown> | null
}

export type FanOutLeague = {
  leagueId: string
  leagueName: string
  /** The bench player to bring in here, scored under THIS league's rules; null when none can come in. */
  startName: string | null
  /** Where to make the change — a verified platform lineup screen, or the in-app team tab. */
  fixHref: string | null
  fixLabel: string | null
  /**
   * No bench player can come in: the free agent who can (freeAgentFallback.ts) — named only for a
   * viewer with AF Pro player depth, the same gate as the Finder's pickup options. Absent otherwise.
   */
  freeAgent?: { name: string; projectedPoints: number | null } | null
  /** That league's VERIFIED claim screen (platformLinks.waiverClaimLink), when no bench player can come in. */
  claimHref?: string | null
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

/** The player an alert is about: his Sleeper id when known, else his name — never the league. */
export function playerKeyOf(a: FanOutAlert): string {
  const id = str(a.metadata?.sleeperId)
  if (id) return `id:${id}`
  const name = str(a.metadata?.playerName) ?? a.title.split(' is ')[0] ?? a.title
  return `name:${name.toLowerCase()}`
}

/** Alerts grouped per player: groups ordered by their most urgent alert, alerts within by urgency. */
export function groupAlertsByPlayer<T extends FanOutAlert>(alerts: readonly T[]): T[][] {
  const groups = new Map<string, T[]>()
  for (const a of alerts) {
    const key = playerKeyOf(a)
    const list = groups.get(key) ?? []
    list.push(a)
    groups.set(key, list)
  }
  return [...groups.values()]
    .map((g) => [...g].sort((x, y) => y.urgencySignal - x.urgencySignal))
    .sort((x, y) => y[0]!.urgencySignal - x[0]!.urgencySignal)
}

/**
 * Title and body for one player's group. With one league the detector's own title stands; with
 * several it says how many, because "is Out and still starting" about one league reads as the
 * whole story. Each league gets one line: the backup to start there, or that none can come in.
 *
 * ⚠ THE DESIGNATION IS STATED, NEVER UPGRADED. A Doubtful player is "listed Doubtful" — the words
 * are the feed's, not "ruled out" — and the swap is phrased as the move to make, not as a fact.
 */
export function fanOutCopy(
  group: readonly FanOutAlert[],
  leagues: readonly FanOutLeague[],
  language?: string | null,
): { title: string; body: string } {
  const m = messagesFor(injuryAlertMessages, language)
  const top = group[0]!
  const name = str(top.metadata?.playerName) ?? top.title.split(' is ')[0] ?? m.yourStarter
  const designation = str(top.metadata?.designation)
  const inactive = top.metadata?.inactive === true
  /** Null when he was declared inactive, which the catalog words on its own. */
  const status = inactive ? null : designation ? m.status(designation) : m.flagged
  const minsList = group.map((a) => a.metadata?.minutesToLock).filter((m): m is number => typeof m === 'number')
  const mins = minsList.length ? Math.min(...minsList) : null
  const stale = group.some((a) => a.metadata?.stale === true)
  const n = group.length

  // The detector writes English only: in Spanish its title and message are rebuilt from the same facts.
  const spanish = language === 'es'
  const title = n > 1 ? m.titleMany(name, status, n) : spanish ? m.title(name, status) : top.title
  const lead = m.lead(name, status, mins)
  const caveat = stale ? m.stale : ''

  // No per-league facts (the lookup failed or timed out): say what the detector said, no more.
  if (leagues.length === 0) {
    const message = spanish ? `${lead}${m.inLineup(str(top.metadata?.leagueName) ?? m.yourLeague)}${caveat}` : top.message
    return { title, body: `${message}${n > 1 ? m.alsoStarts(n - 1) : ''}` }
  }

  const lines = leagues.map((l) => {
    if (l.startName) return m.startHere(l.leagueName, l.startName)
    // 2026-10-09: the dead end the first live digest hit — say who to add, or at least where.
    if (l.freeAgent) return m.addFreeAgent(l.leagueName, l.freeAgent.name, l.freeAgent.projectedPoints?.toFixed(1) ?? null)
    if (l.claimHref) return m.checkFreeAgents(l.leagueName)
    return m.nobody(l.leagueName)
  })
  return { title, body: `${lead} ${lines.join(' ')}${caveat}` }
}

/**
 * The game-day digest (2026-10-08): ONE phone notification for EVERY flagged starter not yet told
 * about today, naming the leagues to fix — "Josh Allen (inactive): KBFL, Maye 26. Travis Kelce
 * (Out): Dynasty." — instead of one player per sweep, which on a Sunday with three starters out
 * took three sweeps and three buzzes to say one thing.
 *
 * With one player it is that player's fan-out copy, unchanged. Each line names at most
 * MAX_LEAGUES_PER_LINE leagues and then "+N more"; the whole body stops at DIGEST_BODY_MAX so a
 * lock screen shows the first players whole rather than every player cut off.
 */
const MAX_LEAGUES_PER_LINE = 3
export const DIGEST_BODY_MAX = 240

export function digestCopy(groups: ReadonlyArray<readonly FanOutAlert[]>, language?: string | null): { title: string; body: string } {
  const m = messagesFor(injuryAlertMessages, language)
  const lines = groups.map((g) => {
    const top = g[0]!
    const name = str(top.metadata?.playerName) ?? top.title.split(' is ')[0] ?? m.yourStarter
    const designation = str(top.metadata?.designation)
    const status = top.metadata?.inactive === true ? null : designation ? m.status(designation) : m.flagged
    const leagues = [...new Set(g.map((a) => str(a.metadata?.leagueName) ?? a.leagueId ?? '').filter(Boolean))]
    const shown = leagues.slice(0, MAX_LEAGUES_PER_LINE).join(', ')
    return m.digestLine(name, status, shown, Math.max(0, leagues.length - MAX_LEAGUES_PER_LINE))
  })
  const leagueCount = new Set(groups.flatMap((g) => g.map((a) => a.leagueId ?? str(a.metadata?.leagueName) ?? ''))).size
  const allOut = groups.every((g) => g[0]!.metadata?.inactive === true || /^out$/i.test(str(g[0]!.metadata?.designation) ?? ''))
  const title = m.digestTitle(groups.length, allOut, leagueCount)
  let body = ''
  for (const line of lines) {
    const next = body ? `${body} ${line}` : line
    if (next.length > DIGEST_BODY_MAX) {
      // A first line too long on its own is cut, never dropped — the body is never just "…".
      body = body ? `${body} …` : `${line.slice(0, DIGEST_BODY_MAX - 1)}…`
      break
    }
    body = next
  }
  return { title, body }
}
