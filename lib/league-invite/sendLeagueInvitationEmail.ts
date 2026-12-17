import { createHash } from 'node:crypto'
import { buildEmailIdempotencyKey } from '@/lib/email/idempotency'
import { getResendClient } from '@/lib/resend-client'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function inviteSubjectName(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80)
}

/** The caller builds the URL using the configured application origin. */
export async function sendLeagueInvitationEmail(input: {
  leagueId: string
  leagueName: string
  email: string
  inviteUrl: string
}): Promise<boolean> {
  const { client, fromEmail } = getResendClient()
  const { leagueId, leagueName, inviteUrl } = input
  const to = input.email.trim().toLowerCase()
  const message = {
    from: fromEmail,
    to,
    subject: `You're invited to join ${inviteSubjectName(leagueName)} on AllFantasy`,
    text: `You've been invited to join ${inviteSubjectName(leagueName)}. Review the invitation at ${inviteUrl}`,
    html: `You've been invited to join <strong>${escapeHtml(leagueName)}</strong>. <a href="${escapeHtml(inviteUrl)}">Review invitation</a>`,
  }
  // Identical retries share a key. A rotated link or different team must be deliverable immediately.
  const digest = createHash('sha256').update(JSON.stringify(message)).digest('hex')
  const result = await client.emails.send(message, {
    idempotencyKey: buildEmailIdempotencyKey('league-invite', leagueId, digest),
  })
  return !result.error && Boolean(result.data?.id)
}
