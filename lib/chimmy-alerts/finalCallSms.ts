/**
 * The injury sweep's FINAL CALL text (2026-10-17, owner-approved once the A2P 10DLC sender cleared):
 * within ~3h of lock, a starter still ruled out and still in the lineup gets one SMS. The dispatcher
 * owns consent, the SMS switch, quiet hours and the daily cap; this owns the on/off switch and words.
 *
 * Pure, so the copy and the switch are testable without the sweep.
 */

import { messagesFor } from '@/lib/i18n/messages'
import { injuryAlertMessages } from './injuryAlertMessages'

/** `INJURY_ALERTS_SMS=off` (or `0` / `false`) turns the final-call text off without a deploy. */
export function injurySmsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.INJURY_ALERTS_SMS?.trim().toLowerCase()
  return !(v === 'off' || v === '0' || v === 'false')
}

/**
 * "Final call: Jeremiyah Love is out and still starting. Guillotine League 26: start Tyler Allgeier.
 * Fix: https://…". The dispatcher slices to 320 characters and Twilio appends the brand and STOP
 * line, so the link goes before the body is trimmed — a text that loses its fix link is just noise.
 */
export const FINAL_CALL_SMS_MAX = 300

/**
 * One accented letter outside the basic SMS alphabet more than halves how much fits in a segment, which
 * doubles what the text costs to send — so a Spanish text drops its accents and «». The ñ is in the
 * basic alphabet and stays.
 */
function plainSms(text: string): string {
  return text
    .replace(/[«»]/g, '"')
    .replace(/[\u00a0-\uffff]/g, (c) => (/ñ/i.test(c) ? c : c.normalize('NFD').replace(/[\u0300-\u036f]/g, '')))
}

export function finalCallSms(copy: { title: string; body: string }, fixUrl: string, language?: string | null): string {
  const m = messagesFor(injuryAlertMessages, language)
  const spanish = language === 'es'
  const words = (text: string) => (spanish ? plainSms(text) : text)
  const cut = spanish ? '...' : '…'
  const head = `${words(m.finalCall(copy.title.replace(/[.\s]+$/, '')))}.`
  const tail = m.smsFix(fixUrl)
  const room = FINAL_CALL_SMS_MAX - head.length - tail.length
  if (room <= 1) return `${head}${tail}`.slice(0, FINAL_CALL_SMS_MAX)
  const body = words(copy.body.trim())
  const middle = body ? ` ${body.length > room - 1 ? `${body.slice(0, Math.max(0, room - 1 - cut.length)).trimEnd()}${cut}` : body}` : ''
  return `${head}${middle}${tail}`
}
