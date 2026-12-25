/**
 * Where a weekly Chimmy message's link says it came from — so we can tell whether the messages
 * bring anyone in (owner's call 2026-09-24: "track whether these emails bring people in").
 *
 * The tag rides the link as `from=`; the /chimmy/chat page reads it back and records the open as
 * an `alert_clicked` personalization event. Only a value in this list is recorded — the parameter
 * is in a URL anyone can type, so anything else is ignored rather than stored.
 *
 * Pure: imported by the renderers (server), the page (server) and tests.
 */

import { messagesFor } from '@/lib/i18n/messages'
import { weeklyCheckMessages } from './weeklyCheckMessages'

const PROACTIVE_FROM = [
  /** In the bell or on the phone. */
  'lineup_check',
  /** In the email. */
  'lineup_check_email',
  'waiver_check',
  'waiver_check_email',
  /** The guillotine chop-release alert (chopRelease.ts). */
  'chop_release',
  'chop_release_email',
] as const

export type ProactiveFrom = (typeof PROACTIVE_FROM)[number]

export function readProactiveFrom(value: unknown): ProactiveFrom | null {
  return typeof value === 'string' && (PROACTIVE_FROM as readonly string[]).includes(value)
    ? (value as ProactiveFrom)
    : null
}

/** Which check a tag belongs to, and through which channel it was opened. */
export function describeProactiveFrom(from: ProactiveFrom): {
  alert: 'lineup_check' | 'waiver_check' | 'chop_release'
  channel: 'email' | 'app'
} {
  return {
    alert: from.startsWith('waiver') ? 'waiver_check' : from.startsWith('chop_release') ? 'chop_release' : 'lineup_check',
    channel: from.endsWith('_email') ? 'email' : 'app',
  }
}

/** Opens Chimmy in that league with the question already typed — one tap to send — and the tag. */
export function chimmyChatHref(args: {
  prompt: string
  leagueId: string
  from: ProactiveFrom
  /** The league's sport. Omitted means NFL — every weekly check before the other-sport waiver check. */
  sport?: string
}): string {
  const q = new URLSearchParams({ prompt: args.prompt, leagueId: args.leagueId, sport: args.sport ?? 'NFL', from: args.from })
  return `/chimmy/chat?${q.toString()}`
}

/**
 * Where the weekly emails send someone to turn on phone alerts: the one screen with the full opt-in
 * card, which handles iPhone's Home Screen step and a blocked permission properly.
 */
const PUSH_SETUP_HREF = '/core/notifications'

export function pushSetupEmailAction(base: string, label = 'Turn on alerts'): { href: string; label: string } {
  return { href: `${base}${PUSH_SETUP_HREF}`, label }
}

/** The line under both weekly emails. Escaping is the caller's — `base` is a trusted origin. */
export function pushSetupEmailLine(base: string, language?: string): string {
  const m = messagesFor(weeklyCheckMessages, language)
  const { href, label } = pushSetupEmailAction(base, m.turnOnAlerts)
  return `<div style="margin:18px 0 0 0;padding-top:12px;border-top:1px solid #27272a;color:#a1a1aa;font-size:13px">${m.wantOnPhone} <a href="${href}" style="color:#ffffff;font-weight:700;text-decoration:underline">${label}</a></div>`
}
