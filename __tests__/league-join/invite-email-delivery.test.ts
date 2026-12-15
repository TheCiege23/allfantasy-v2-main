import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sendLeagueInvitationEmail } from '@/lib/league-invite/sendLeagueInvitationEmail'

const send = vi.hoisted(() => vi.fn())
vi.mock('@/lib/resend-client', () => ({
  getResendClient: () => ({ fromEmail: 'no-reply@example.invalid', client: { emails: { send } } }),
}))

const invite = {
  leagueId: 'league-1',
  leagueName: 'Pirate Crew',
  email: 'Test@example.invalid',
  inviteUrl: 'https://example.invalid/join?code=ONE&team=rosterFirst',
}

describe('commissioner invitation delivery', () => {
  beforeEach(() => { send.mockReset().mockResolvedValue({ data: { id: 'provider-id' }, error: null }) })

  it('reuses a key for the same invitation, changing it only when the message changes', async () => {
    expect(await sendLeagueInvitationEmail(invite)).toBe(true)
    await sendLeagueInvitationEmail({ ...invite, email: invite.email.toLowerCase() })
    await sendLeagueInvitationEmail({ ...invite, inviteUrl: invite.inviteUrl.replace('First', 'Second') })
    await sendLeagueInvitationEmail({ ...invite, inviteUrl: invite.inviteUrl.replace('ONE', 'TWO') })
    const keys = send.mock.calls.map(([, opts]) => opts.idempotencyKey)
    expect(keys[0]).toEqual(keys[1])
    expect(new Set(keys).size).toBe(3)
    expect(keys.join(' ')).not.toMatch(/@|ONE|TWO|roster/)
    const message = send.mock.calls[0][0]
    expect(message.html).toContain('?code=ONE&amp;team=rosterFirst')
    expect(message.text).toContain(invite.inviteUrl)
  })

  it.each([{ error: { message: 'Rejected' } }, { data: null, error: null }])('needs a provider message id', async (response) => {
    send.mockResolvedValue(response)
    expect(await sendLeagueInvitationEmail(invite)).toBe(false)
  })
})
