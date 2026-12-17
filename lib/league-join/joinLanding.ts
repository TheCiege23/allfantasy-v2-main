/**
 * Where a successful `/join?code=` lands. An imported league is joined as a member (no team is
 * taken — see POST /api/leagues/join), and what that member came for is the league's conversation, so
 * they land IN it. A league created here lands on its home, where the new team is — or, before the
 * draft, on its Draft tab (owner, 2026-11-30).
 */
export function joinLandingHref(data: { leagueId: string; memberOnly?: boolean; preDraft?: boolean }): string {
  if (data.memberOnly) return `/league/${data.leagueId}?openChat=league`
  // A team taken before the draft lands on the Draft tab: the draft is the next thing that happens.
  return data.preDraft ? `/league/${data.leagueId}?tab=draft` : `/league/${data.leagueId}`
}

/**
 * Back to this same invite after signing in, set to join at once — one tap, not a second visit.
 * `src` (e.g. `recap`) rides along so the join is still counted against where the link came from, and
 * `team` (a seat-specific link) so signing in does not lose which team the person was invited to take.
 */
export function joinCallbackUrl(code: string, src?: string | null, team?: string | null): string {
  const tag = inviteSource(src) ? `&src=${src}` : ''
  const seat = inviteSeat(team) ? `&team=${team}` : ''
  return `/join?code=${encodeURIComponent(code)}&go=1${tag}${seat}`
}

/** The `src` of an invite link, if it is a plain tag; anything else is dropped rather than recorded. */
export function inviteSource(raw: string | null | undefined): string | null {
  return raw && /^[a-z0-9_-]{1,32}$/i.test(raw) ? raw : null
}

/**
 * The `team` of a seat-specific invite link (a `Roster.id`, uuid or cuid), if it looks like one; anything else is
 * dropped, and the join falls back to the league's ordinary team assignment.
 */
export function inviteSeat(raw: string | null | undefined): string | null {
  return raw && /^[a-z0-9_-]{8,64}$/i.test(raw) ? raw : null
}

/** Rebuild an invitation for the verification email. Never auto-claim from a mailbox,
 * which can open in another browser or under a different manager's session. */
export function signupSeatReturnPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/join?') || value.length > 512 || value.includes('#')) return null
  const params = new URLSearchParams(value.slice('/join?'.length))
  const code = params.get('code')
  const team = inviteSeat(params.get('team'))
  if (!team || !code || !/^[a-z0-9_-]{1,128}$/i.test(code)) return null
  if (params.getAll('code').length !== 1 || params.getAll('team').length !== 1) return null
  return seatInviteUrl('/join?code=' + encodeURIComponent(code), team)
}

/** A link that invites someone to take one specific open team: the league's invite link plus `team=<Roster.id>`. */
export function seatInviteUrl(leagueInviteUrl: string, rosterId: string): string {
  const separator = leagueInviteUrl.includes('?') ? '&' : '?'
  return `${leagueInviteUrl}${separator}team=${encodeURIComponent(rosterId)}`
}
