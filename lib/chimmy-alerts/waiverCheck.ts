import { formatFaab } from '@/lib/waiver-wire/faabBudgetLimit'
import type { WaiverBoardRow, WaiverPlayer } from '@/lib/core-app/waiversBoard'
import { messagesFor } from '@/lib/i18n/messages'
import { renderNotificationEmail } from '@/lib/notifications/designedNotificationEmail'
import { nflNotificationImage, notificationImageUrl } from '@/lib/notifications/notificationImages'
import { preferenceMuteReason, type ChimmyAlertPreferenceMuteReason } from './ChimmyAlertSuppressionEngine'
import type { ScheduledGame } from './lineupCheck'
import { chimmyChatHref, pushSetupEmailAction, type ProactiveFrom } from './proactiveLinks'
import type { ChimmyAlertUserPreferences } from './types'
import { weeklyCheckMessages } from './weeklyCheckMessages'

/**
 * CHIMMY'S WAIVER CHECK — the second weekly message (owner's call 2026-09-24: "start on 1 and 2").
 *
 * On Tuesday, once last week is played and the projection feed has moved to the week ahead,
 * Chimmy tells each manager the best pickup on each of their wires — when it is worth a claim.
 *
 * The numbers are the /core Waivers board's (`getWaiversBoard`), not new maths: the best player
 * nobody in the league rosters who adds the most to your starting lineup (`waiverSwap.ts`), with a priced drop, scored under
 * that league's own rules for the coming week. No model call, so it costs nothing to run for every
 * manager, and every figure in the message is one that screen would show.
 *
 * ── 🛑 ONLY A REAL SWAP, ONLY WHEN IT IS WORTH A CLAIM ─────────────────────────────────────────
 *   - a DROP must be priced. The board also reports a gross figure when no bench player could be
 *     priced; "add him" with nothing to drop is not a move anyone can make on a full roster;
 *   - the net gain must reach WAIVER_CHECK_MIN_GAIN projected points for the week. Less than that
 *     is inside projection noise, and a Tuesday message about noise teaches people to ignore
 *     Tuesday messages.
 *
 * ── WHAT IT CANNOT KNOW, AND SAYS ──────────────────────────────────────────────────────────────
 * Unrostered is not the same as claimable, and rosters are as of the last sync — the email says
 * both, and its link asks Chimmy to price the exact move, which re-reads the league first.
 *
 * ── WHEN ───────────────────────────────────────────────────────────────────────────────────────
 * No league's real waiver day is on file (`LeagueWaiverSettings` timing is our creation default,
 * and no Sleeper import carries `waiver_day_of_week` — measured 2026-09-24). So the window is keyed
 * on the SCHEDULE: from 60h to 12h before the coming week's first kickoff — Tuesday midday ET for
 * a Thursday opener — and never while last week is still being played.
 */

/** A swap must gain this many projected points for the week before Chimmy messages about it. */
export const WAIVER_CHECK_MIN_GAIN = 2
/** Leagues named in one message; the rest are a tap away on the Waivers board. */
const WAIVER_CHECK_MAX_LEAGUES = 5

const WAIVER_CHECK_OPENS_BEFORE_MS = 60 * 60 * 60 * 1000
const WAIVER_CHECK_CLOSES_BEFORE_MS = 12 * 60 * 60 * 1000
/** Last week's final game must have kicked off at least this long ago — it is over, not in play. */
const LAST_WEEK_SETTLED_AFTER_MS = 4 * 60 * 60 * 1000

/** The alert type, as the Chimmy alert controls name types they can mute. */
export const WAIVER_CHECK_ALERT_TYPE = 'waiver_check'

/* ── When ─────────────────────────────────────────────────────────────────────────────────────── */

export function firstKickoff(games: readonly ScheduledGame[]): Date | null {
  let first: number | null = null
  for (const g of games) {
    const t = g.startTime?.getTime()
    if (t == null || !Number.isFinite(t)) continue
    if (first == null || t < first) first = t
  }
  return first == null ? null : new Date(first)
}

export function lastKickoff(games: readonly ScheduledGame[]): Date | null {
  let last: number | null = null
  for (const g of games) {
    const t = g.startTime?.getTime()
    if (t == null || !Number.isFinite(t)) continue
    if (last == null || t > last) last = t
  }
  return last == null ? null : new Date(last)
}

type WaiverCheckWindow = 'early' | 'open' | 'closed'

export function waiverCheckWindow(args: {
  /** The coming week's first kickoff. */
  firstKickoff: Date
  /** Last week's final kickoff, when known. */
  previousLastKickoff: Date | null
  now: Date
}): WaiverCheckWindow {
  const until = args.firstKickoff.getTime() - args.now.getTime()
  if (until > WAIVER_CHECK_OPENS_BEFORE_MS) return 'early'
  if (until < WAIVER_CHECK_CLOSES_BEFORE_MS) return 'closed'
  const prev = args.previousLastKickoff
  if (prev && args.now.getTime() < prev.getTime() + LAST_WEEK_SETTLED_AFTER_MS) return 'early'
  return 'open'
}

/* ── What ─────────────────────────────────────────────────────────────────────────────────────── */

export type WaiverPick = {
  leagueId: string
  leagueName: string
  week: number
  add: WaiverPlayer
  drop: WaiverPlayer
  netGain: number
  faabRemaining: number | null
}

/** The board's rows worth a message: a priced swap, gaining enough, best first, capped. */
export function selectWaiverPicks(
  rows: readonly WaiverBoardRow[],
  week: number,
  opts: { minGain?: number; max?: number } = {},
): WaiverPick[] {
  const minGain = opts.minGain ?? WAIVER_CHECK_MIN_GAIN
  const max = opts.max ?? WAIVER_CHECK_MAX_LEAGUES
  return rows
    .filter((r): r is WaiverBoardRow & { drop: WaiverPlayer } => r.drop != null && Number.isFinite(r.netGain) && r.netGain >= minGain)
    .sort((a, b) => b.netGain - a.netGain || (a.leagueId < b.leagueId ? -1 : 1))
    .slice(0, max)
    .map((r) => ({
      leagueId: r.leagueId,
      leagueName: r.leagueName,
      week,
      add: r.add,
      drop: r.drop,
      netGain: r.netGain,
      faabRemaining: r.faabRemaining,
    }))
}

/* ── Whether you asked not to hear it ─────────────────────────────────────────────────────────── */

/** The Chimmy alert controls' Waivers class, the type, or a league — the engine's own rule. */
export function waiverCheckMutedBy(
  prefs: ChimmyAlertUserPreferences | null | undefined,
  leagueId?: string | null,
): ChimmyAlertPreferenceMuteReason | null {
  return preferenceMuteReason({ class: 'waiver', type: WAIVER_CHECK_ALERT_TYPE, leagueId: leagueId ?? null }, prefs)
}

/* ── Where it lands ───────────────────────────────────────────────────────────────────────────── */

/** `chimmy-waiver-check:<season>-w<week>` — one per user per week; the dispatcher appends `:<userId>`. */
export function waiverCheckDedupeKey(season: string | number, week: number): string {
  return `chimmy-waiver-check:${season}-w${week}`
}

/** The exact move, asked of Chimmy — which prices it against the lineup after re-reading the league. */
export function waiverCheckPrompt(pick: Pick<WaiverPick, 'add' | 'drop'>, language?: string): string {
  return messagesFor(weeklyCheckMessages, language).pickupPrompt(pick.add.name, pick.drop.name)
}

export function waiverCheckHref(pick: WaiverPick, from: ProactiveFrom = 'waiver_check', language?: string): string {
  return chimmyChatHref({ prompt: waiverCheckPrompt(pick, language), leagueId: pick.leagueId, from })
}

/** The Waivers board, opened on that league — the full wire, not just Chimmy's pick. */
export function waiverBoardHref(leagueId: string): string {
  return `/core/waivers?league=${encodeURIComponent(leagueId)}`
}

/* ── What it says ─────────────────────────────────────────────────────────────────────────────── */

const fmt = (n: number) => n.toFixed(1)

function who(p: WaiverPlayer): string {
  const bits = [p.position, p.team].filter(Boolean).join(', ')
  return bits ? `${p.name} (${bits})` : p.name
}

function shortName(name: string, yourLeague: string): string {
  const t = name.trim() || yourLeague
  return t.length > 32 ? `${t.slice(0, 31)}…` : t
}

/** "add X (RB, PIT), drop Y — +4.3 projected pts in week 4 · $57 FAAB left." */
export function describePick(p: WaiverPick, language?: string): string {
  const m = messagesFor(weeklyCheckMessages, language)
  const faab = p.faabRemaining != null ? m.faabLeft(formatFaab(p.faabRemaining)) : ''
  return m.pick(who(p.add), p.drop.name, fmt(p.netGain), p.week, faab)
}

type WaiverCheckMessage = {
  title: string
  body: string
  actionHref: string
  actionLabel: string
  imageUrl: string | null
  email: { subject: string; html: string }
}

const BODY_MAX = 300

export function renderWaiverCheck(
  picks: readonly WaiverPick[],
  opts: { baseUrl?: string | null; language?: string } = {},
): WaiverCheckMessage | null {
  if (picks.length === 0) return null
  const m = messagesFor(weeklyCheckMessages, opts.language)
  const top = picks[0]!
  const week = top.week

  const title =
    picks.length === 1
      ? m.pickTitle(shortName(top.leagueName, m.yourLeague), top.add.name, fmt(top.netGain))
      : m.pickTitleMany(picks.length)

  let body = picks.map((p) => `${shortName(p.leagueName, m.yourLeague)}: ${describePick(p, opts.language)}`).join('\n')
  if (body.length > BODY_MAX) body = `${body.slice(0, BODY_MAX - 1).trimEnd()}…`

  const base = opts.baseUrl ?? ''
  const photo = (p: WaiverPick) => notificationImageUrl(p.add.imageUrl) ?? nflNotificationImage(p.add.playerId)
  const sections = picks.map((p) => ({
    title: p.leagueName.trim() || m.yourLeagueHeading,
    items: [{
      title: m.add(who(p.add)),
      detail: `${m.drop(p.drop.name)} · ${m.projectedPts(fmt(p.netGain))}${p.faabRemaining == null ? '' : m.faabLeft(formatFaab(p.faabRemaining))}`,
      imageUrls: [photo(p)],
    }],
    actions: [
      { label: m.reviewPickup, href: `${base}${waiverCheckHref(p, 'waiver_check_email', opts.language)}` },
      { label: m.viewWaivers, href: `${base}${waiverBoardHref(p.leagueId)}` },
    ],
  }))
  const html = renderNotificationEmail({
    category: m.waiverEmailCategory(week),
    title: m.waiverEmailTitle(picks.length),
    summary: m.waiverEmailSummary,
    sections,
    footerAction: pushSetupEmailAction(base, m.turnOnAlerts),
    baseUrl: opts.baseUrl,
    language: opts.language,
  })

  return { title, body, actionHref: waiverCheckHref(top, 'waiver_check', opts.language), actionLabel: m.reviewPickup, imageUrl: photo(top), email: { subject: title, html } }
}
