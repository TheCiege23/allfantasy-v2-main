'use client'

/**
 * Legacy league join by opaque token (`/join/[token]`).
 * Prefer unified `/invite/accept?code=...` for new invite links; this page remains for existing URLs.
 */

import { sportDisplayName } from '@/lib/league-settings-hub/sportProfile'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'

import { ManagerRoleBadge } from '@/components/ManagerRoleBadge'
import { ClassGateNotice, isClassGateBlocked, type ClassGateBlocked } from '@/components/league-join/ClassGateNotice'
import { ENGAGEMENT, RECAP_SHARE } from '@/lib/analytics/eventNames'
import { sendProductAnalyticsBeacon } from '@/lib/analytics/client'
import { ZombieHowItWorks, ZombieJoinHero, type ZombieJoinPreview } from '@/components/zombie/ZombieJoin'
import { InviteJoinWelcome } from '@/components/league-join/InviteJoinWelcome'
import { LeagueInviteDraftDetails } from '@/components/invite/LeagueInviteCard'
import type { InviteLeagueCard } from '@/lib/league-join/inviteLeagueCard'
import { joinLandingHref } from '@/lib/league-join/joinLanding'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

import './join-invite.css'

type TeamOption = {
  id: string
  externalId: string
  teamName: string
  ownerName: string
  avatarUrl: string | null
  role: string
  isOrphan: boolean
  isClaimed: boolean
  claimEligibility?: 'claimed' | 'matched' | 'open' | 'locked'
}

type InvitePayload = {
  card?: InviteLeagueCard | null
  leagueId: string
  leagueName: string | null
  sport: string
  teamCount: number | null
  /** The invite creator's team owner name, else the commissioner's; null when neither is known. */
  inviterName?: string | null
  careerBlocked?: ClassGateBlocked | null
  teams: TeamOption[]
  /** Set when the signed-in viewer already has a seat here (the claim would refuse them with a 409). */
  you?: { teamName: string | null } | null
  /** Present for a Zombie league: the page wears its hero and how-it-works around the team picker. */
  zombie?: ZombieJoinPreview | null
}

function buildSleeperAvatarUrl(value: string | null) {
  if (!value) return null
  if (value.startsWith('http://') || value.startsWith('https://')) return value
  return `https://sleepercdn.com/avatars/${value}`
}

function getInitials(value: string) {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'AF'
}

/** Why a link no longer works, from the invite GET's 404 (`reason`). */
type DeadLink = {
  reason: 'not_found' | 'turned_off' | 'expired' | 'used_up'
  inviterName: string | null
  leagueName: string | null
}

const DEAD_LINK_TITLE_ES: Record<DeadLink['reason'], string> = {
  expired: 'Este enlace de invitación caducó',
  used_up: 'Se agotaron los usos de esta invitación',
  turned_off: 'El enlace de invitación está desactivado',
  not_found: 'No encontramos este enlace de invitación',
}

const DEAD_LINK_TITLE: Record<DeadLink['reason'], string> = {
  expired: 'This invite link has expired',
  used_up: 'This invite link has been used up',
  turned_off: 'This invite link was turned off',
  not_found: "We can't find this invite link",
}

/** One sentence: who to ask, and (for a link we never knew) to check it was copied whole. */
function deadLinkAdvice(dead: DeadLink): string {
  const who = dead.inviterName ? dead.inviterName : 'the commissioner'
  const league = dead.leagueName ? ` to ${dead.leagueName}` : ''
  return dead.reason === 'not_found'
    ? `Check that you copied the whole link, or ask ${who} for a new one.`
    : `Ask ${who} for a new link${league}.`
}

/* The focus ring every control here shares: the browser default is near invisible on this dark page. */
const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#07101f]'

function Spinner() {
  return <div className="h-10 w-10 animate-spin rounded-full border-2 border-cyan-400/30 border-t-cyan-300" />
}

export default function JoinLeagueInvitePage() {
  const params = useParams<{ token: string }>() ?? ({} as { token: string })
  const router = useRouter()
  const { status } = useSession()
  const es = useOptionalLanguage().language === 'es'
  const token = typeof params?.token === 'string' ? params.token : ''

  const [invite, setInvite] = useState<InvitePayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  /*
   * WHY the load failed. A 404/400 is a dead link ("no longer valid"); anything else — a 500, a timeout,
   * no signal — says nothing about the link, which may be fine. Both used to read "This invite is no
   * longer valid" with only a way out, so an invitee holding a good link gave up on a network blip.
   */
  const [loadFailure, setLoadFailure] = useState<'invalid' | 'unreachable' | null>(null)
  const [deadLink, setDeadLink] = useState<DeadLink | null>(null)
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null)
  const [claiming, setClaiming] = useState(false)
  const [claimError, setClaimError] = useState<string | null>(null)
  const [classBlocked, setClassBlocked] = useState<ClassGateBlocked | null>(null)
  const openCounted = useRef(false)

  const fetchInvite = useCallback(async () => {
    if (!token) {
      setLoadError('Invite not found or expired.')
      setLoadFailure('invalid')
      setDeadLink({ reason: 'not_found', inviterName: null, leagueName: null })
      setLoading(false)
      return
    }

    setLoading(true)
    setLoadError(null)
    setLoadFailure(null)
    setDeadLink(null)

    try {
      const response = await fetch(`/api/league/invite?token=${encodeURIComponent(token)}`, {
        cache: 'no-store',
      })
      const payload = (await response.json().catch(() => null)) as
        | InvitePayload
        | { error?: string; reason?: string; inviterName?: string | null; leagueName?: string | null }
        | null

      if (!response.ok) {
        const message = payload && 'error' in payload && typeof payload.error === 'string'
          ? payload.error
          : 'Invite not found or expired.'
        setInvite(null)
        setLoadError(message)
        setLoadFailure(response.status === 404 || response.status === 400 ? 'invalid' : 'unreachable')
        const dead = (payload ?? {}) as { reason?: unknown; inviterName?: unknown; leagueName?: unknown }
        setDeadLink({
          reason:
            dead.reason === 'expired' || dead.reason === 'used_up' || dead.reason === 'turned_off'
              ? dead.reason
              : 'not_found',
          inviterName: typeof dead.inviterName === 'string' ? dead.inviterName : null,
          leagueName: typeof dead.leagueName === 'string' ? dead.leagueName : null,
        })
        return
      }

      setInvite(payload as InvitePayload)
      setClassBlocked(null)
    } catch {
      setInvite(null)
      setLoadError('Unable to load invite details right now.')
      setLoadFailure('unreachable')
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    void fetchInvite()
  }, [fetchInvite])

  /*
   * One open per visit, once the league is known and we know whether they are signed in — the same
   * `product.league_invite.open` the /join?code= page sends, with `src: 'token'` so the two pages can be
   * told apart (2026-12-03: this page was redesigned in Simplify Phase 1 and recorded no open or join, so
   * invite -> joined could not be measured for it). Coming back from Google/Apple reloads this page; the
   * tab's sessionStorage remembers the first open, so that one counts as `returning`.
   */
  useEffect(() => {
    if (openCounted.current || !invite?.leagueId || status === 'loading') return
    openCounted.current = true
    let returning = false
    try {
      const key = `af_invite_open_${token}`
      returning = window.sessionStorage.getItem(key) === '1'
      window.sessionStorage.setItem(key, '1')
    } catch {
      // Storage blocked: count it as a first open.
    }
    sendProductAnalyticsBeacon(RECAP_SHARE.INVITE_OPEN, {
      leagueId: invite.leagueId,
      src: 'token',
      signedIn: status === 'authenticated',
      returning,
    })
  }, [invite?.leagueId, status, token])

  const availableTeams = useMemo(
    () => {
      const unclaimed = (invite?.teams ?? []).filter((team) => !team.isClaimed)
      const matched = unclaimed.filter((team) => team.claimEligibility === 'matched')
      if (matched.length > 0) return matched
      return unclaimed.filter((team) => (team.claimEligibility ?? 'open') !== 'locked')
    },
    [invite]
  )

  const hasLockedTeams = useMemo(
    () => (invite?.teams ?? []).some((team) => !team.isClaimed && team.claimEligibility === 'locked'),
    [invite]
  )

  const selectedTeam = useMemo(
    () => availableTeams.find((team) => team.id === selectedTeamId) ?? null,
    [availableTeams, selectedTeamId]
  )

  useEffect(() => {
    if (!selectedTeamId && availableTeams.length > 0) {
      setSelectedTeamId(availableTeams[0].id)
    }
  }, [availableTeams, selectedTeamId])

  const rankBlocked = classBlocked ?? (selectedTeam?.claimEligibility === 'matched' ? null : invite?.careerBlocked)

  const handleClaim = useCallback(async () => {
    if (!selectedTeam || !token) return

    setClaiming(true)
    setClaimError(null)

    try {
      const response = await fetch('/api/league/invite/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          teamExternalId: selectedTeam.externalId,
        }),
      })

      const payload = (await response.json().catch(() => null)) as { error?: string; leagueId?: string; preDraft?: boolean } | null

      if (!response.ok && isClassGateBlocked(payload)) {
        setClassBlocked(payload)
        setClaiming(false)
        return
      }

      if (!response.ok) {
        setClaimError(payload?.error ?? 'Unable to claim this team right now.')
        setClaiming(false)
        if (response.status === 409) {
          void fetchInvite()
        }
        return
      }

      const claimedLeagueId = typeof payload?.leagueId === 'string' ? payload.leagueId : invite?.leagueId
      sendProductAnalyticsBeacon(ENGAGEMENT.JOIN_INVITE_TEAM_CLAIM, {
        leagueId: claimedLeagueId ?? null,
        teamExternalId: selectedTeam.externalId,
      })
      // The pair to the open above: invite -> joined, on the same event the /join?code= page sends.
      sendProductAnalyticsBeacon(RECAP_SHARE.INVITE_JOINED, {
        leagueId: claimedLeagueId ?? null,
        src: 'token',
        memberOnly: false,
        alreadyMember: false,
      })

      router.push(
        claimedLeagueId ? joinLandingHref({ leagueId: claimedLeagueId, preDraft: payload?.preDraft }) : '/dashboard'
      )
      router.refresh()
      /*
       * No `finally` reset: router.push returns at once, so re-enabling here let a second tap re-post
       * the claim while the league page loaded, and it came back 409. The button stays busy until the
       * page changes; only a failure hands it back.
       */
    } catch {
      setClaimError('Unable to claim this team right now.')
      setClaiming(false)
    }
  }, [fetchInvite, invite?.leagueId, router, selectedTeam, token])

  const callbackUrl = `/join/${token}`
  const zombie = !loading && !loadError ? invite?.zombie ?? null : null

  // Light mode: `.mode-readable` (app/globals.css) turns `text-white` dark but cannot see the page's
  // own dark backgrounds. `af-join` repaints the regular page from the light tokens (join-invite.css);
  // the Zombie page is a themed dark screen, so `af-draft-dark` keeps its white text white.
  //
  // `pb-36` (144px), not `py-10`: the floating theme button (GlobalModeToggle) sits 86px above the bottom
  // edge here and is 44px tall on a phone, so it covers 86-130px from the bottom. With 40px of room the
  // end of the page settled under it and nothing could scroll it clear: "Have an account? Sign in" at
  // 375x667, and Terms / State notice on a 280px Fold cover (measured 2026-12-04).

  return (
    <main
      className={
        zombie
          ? 'af-draft-dark min-h-screen bg-[#07080d] text-white'
          : 'af-join min-h-screen bg-[radial-gradient(circle_at_top,_rgba(34,211,238,0.14),_transparent_30%),linear-gradient(180deg,#040915_0%,#07101f_55%,#02060f_100%)] px-4 pt-10 pb-36 text-white sm:px-6 lg:px-8'
      }
    >
      {/* A way home, as on sign-in and sign-up: a signed-out invitee has no dashboard to go back to. */}
      <header className={zombie ? 'mx-auto flex max-w-5xl items-center px-4 pt-4 sm:px-6' : 'mx-auto flex max-w-5xl items-center'}>
        <Link
          href="/"
          data-testid="join-home"
          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-slate-200 transition hover:text-white active:opacity-70 ${FOCUS_RING}`}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden focusable="false">
            <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Home
        </Link>
      </header>
      {zombie && invite ? (
        <ZombieJoinHero leagueName={invite.leagueName ?? 'Zombie League'} sport={invite.sport} zombie={zombie} />
      ) : null}
      <div className={zombie ? 'mx-auto max-w-5xl px-4 pb-8 sm:px-6' : 'mx-auto flex min-h-[80vh] max-w-5xl items-center justify-center'}>
        <div className="af-join-card w-full rounded-[28px] border border-white/10 bg-white/[0.04] p-6 shadow-[0_30px_120px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:p-8">
          {loading || status === 'loading' ? (
            <div className="flex min-h-[360px] flex-col items-center justify-center gap-4 text-center">
              <Spinner />
              <div>
                <p className="text-sm font-semibold uppercase tracking-[0.28em] text-cyan-300/80">League Invite</p>
                <h1 className="mt-3 text-2xl font-black text-white sm:text-3xl">Loading your join link</h1>
                <p className="mt-2 text-sm text-slate-300">Pulling league details and available teams now.</p>
              </div>
            </div>
          ) : loadFailure === 'unreachable' ? (
            <div
              className="mx-auto flex min-h-[360px] max-w-xl flex-col items-center justify-center text-center"
              role="alert"
              data-testid="join-invite-unreachable"
            >
              <h1 className="text-3xl font-black text-white">{es ? 'No pudimos cargar la invitación' : "We couldn't load this invite"}</h1>
              <p className="mt-3 max-w-md text-sm text-slate-300">
                Your link is probably fine. Check your connection, then try again.
              </p>
              <button
                type="button"
                onClick={() => void fetchInvite()}
                className="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-2xl border border-cyan-400/40 bg-cyan-400/15 px-6 py-3 text-sm font-semibold text-cyan-50 transition hover:border-cyan-300/60 hover:bg-cyan-400/20 active:bg-cyan-400/25"
              >
                {es ? 'Reintentar' : 'Try again'}
              </button>
            </div>
          ) : loadError || !invite ? (
            /*
             * Says which way the link died and who can send a new one (UX audit, 2026-12-04). It was one
             * "no longer valid" for expired, used-up and mistyped links alike, and its only exit was the
             * dashboard — which a signed-out invitee does not have.
             */
            <div className="mx-auto flex min-h-[360px] max-w-xl flex-col items-center justify-center text-center" data-testid="join-invite-dead">
              <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-black uppercase tracking-[0.24em] text-red-200">
                Invite unavailable
              </div>
              <h1 className="mt-5 text-3xl font-black text-white" data-testid="join-invite-dead-title">
                {(es ? DEAD_LINK_TITLE_ES : DEAD_LINK_TITLE)[deadLink?.reason ?? 'not_found']}
              </h1>
              <p className="mt-3 max-w-md text-sm text-slate-300" data-testid="join-invite-dead-advice">
                {deadLinkAdvice(deadLink ?? { reason: 'not_found', inviterName: null, leagueName: null })}
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                {status === 'authenticated' ? (
                  <Link
                    href="/core"
                    data-testid="join-dead-leagues"
                    className={`inline-flex min-h-[44px] items-center justify-center rounded-2xl border border-cyan-400/40 bg-cyan-400/15 px-6 py-3 text-sm font-semibold text-cyan-50 transition hover:border-cyan-300/60 hover:bg-cyan-400/20 active:bg-cyan-400/25 ${FOCUS_RING}`}
                  >
                    Go to my leagues
                  </Link>
                ) : (
                  <>
                    <Link
                      href="/login"
                      data-testid="join-dead-signin"
                      className={`inline-flex min-h-[44px] items-center justify-center rounded-2xl border border-cyan-400/40 bg-cyan-400/15 px-6 py-3 text-sm font-semibold text-cyan-50 transition hover:border-cyan-300/60 hover:bg-cyan-400/20 active:bg-cyan-400/25 ${FOCUS_RING}`}
                    >
                      {es ? 'Inicia sesión' : 'Sign in'}
                    </Link>
                    <Link
                      href="/"
                      data-testid="join-dead-home"
                      className={`inline-flex min-h-[44px] items-center justify-center rounded-2xl border border-white/10 bg-white/10 px-6 py-3 text-sm font-semibold text-white transition hover:border-white/20 hover:bg-white/15 active:bg-white/20 ${FOCUS_RING}`}
                    >
                      {es ? 'Inicio' : 'Home'}
                    </Link>
                  </>
                )}
              </div>
            </div>
          ) : status === 'unauthenticated' ? (
            /*
             * Signed out: the inviter, the league and one tap to join (docs/simplify/PLAN.md, Phase 1).
             * Open teams are counted before sign-in, when nobody's linked accounts are known yet, so
             * imported placeholders that only a matching account can claim ('locked') are left out.
             */
            <InviteJoinWelcome
              leagueName={invite.leagueName ?? 'this league'}
              sportLabel={sportDisplayName(invite.sport) ?? invite.sport}
              teamCount={invite.teamCount ?? invite.teams.length}
              openTeams={invite.teams.filter((t) => !t.isClaimed && t.claimEligibility !== 'locked').length}
              inviterName={invite.inviterName ?? null}
              callbackUrl={callbackUrl}
              showTitle={!zombie}
              draft={invite.card?.draft}
            />
          ) : invite.you ? (
            /*
             * Already a member: say so and take them in. Before, the page dropped their own claimed team
             * and read "League full", or let them pick an open team the claim then refused with a 409.
             */
            <div
              className="mx-auto flex min-h-[360px] max-w-xl flex-col items-center justify-center text-center"
              data-testid="join-already-member"
            >
              <h1 className="text-3xl font-black text-white">
                {es ? `Ya estás en ${invite.leagueName ?? 'esta liga'}` : `You're already in ${invite.leagueName ?? 'this league'}`}
              </h1>
              <p className="mt-3 max-w-md text-sm text-slate-300">
                {invite.you.teamName
                  ? (es ? `Tu equipo es ${invite.you.teamName}.` : `Your team is ${invite.you.teamName}.`)
                  : (es ? 'Ya tienes un equipo en esta liga.' : 'You already have a team here.')}
              </p>
              <Link
                href={`/league/${invite.leagueId}`}
                className="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-2xl border border-cyan-400/40 bg-cyan-400/15 px-6 py-3 text-sm font-semibold text-cyan-50 transition hover:border-cyan-300/60 hover:bg-cyan-400/20 active:bg-cyan-400/25"
              >
                {es ? 'Abrir liga' : 'Open league'}
              </Link>
            </div>
          ) : availableTeams.length === 0 ? (
            <div className="mx-auto flex min-h-[360px] max-w-xl flex-col items-center justify-center text-center">
              <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-black uppercase tracking-[0.24em] text-slate-200">
                {hasLockedTeams ? 'Account match required' : 'League full'}
              </div>
              <h1 className="mt-5 text-3xl font-black text-white">
                {hasLockedTeams ? (es ? 'Conecta la cuenta de tu equipo' : 'Link the right platform account to claim your imported team')
                  : (es ? 'Todos los equipos están ocupados' : 'All teams have already been claimed')}
              </h1>
              <p className="mt-3 max-w-md text-sm text-slate-300">
                {hasLockedTeams
                  ? `This invite found imported placeholders for ${invite.leagueName ?? 'this league'}, but none match your linked account yet.`
                  : `${invite.leagueName ?? 'This league'} is already fully assigned. Head back to your dashboard to explore your leagues.`}
              </p>
              <Link
                href={hasLockedTeams ? '/settings?tab=connected' : '/core'}
                className={`mt-6 inline-flex min-h-[44px] items-center justify-center rounded-full border border-white/10 bg-white/10 px-5 py-3 text-sm font-semibold text-white transition hover:border-white/20 hover:bg-white/15 active:bg-white/20 ${FOCUS_RING}`}
              >
                {hasLockedTeams ? (es ? 'Conectar cuenta' : 'Connect account') : (es ? 'Ver mis ligas' : 'Go to dashboard')}
              </Link>
            </div>
          ) : (
            <div>
              <div className="max-w-2xl">
                <div className="inline-flex rounded-full border border-cyan-400/25 bg-cyan-400/10 px-3 py-1 text-[11px] font-black uppercase tracking-[0.28em] text-cyan-200">
                  {es ? 'Elige tu equipo' : 'Claim your team'}
                </div>
                {zombie ? null : (
                  <h1 className="mt-5 text-3xl font-black text-white sm:text-4xl">{invite.leagueName ?? 'Join this league'}</h1>
                )}
                <p className="mt-3 text-sm text-slate-300">
                  Pick your team, then tap the button below. Teams that match your linked account are shown first.
                </p>
                {invite.card ? (
                  <div className="mt-4 rounded-2xl border border-white/10 px-4 py-3 text-sm">
                    <LeagueInviteDraftDetails draft={invite.card.draft} />
                  </div>
                ) : null}
              </div>

              <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {availableTeams.map((team) => {
                  const isSelected = selectedTeamId === team.id
                  const avatarUrl = buildSleeperAvatarUrl(team.avatarUrl)
                  return (
                    <button
                      key={team.id}
                      type="button"
                      onClick={() => {
                        setSelectedTeamId(team.id)
                        setClaimError(null)
                      }}
                      aria-pressed={isSelected}
                      className={`rounded-3xl border p-4 text-left transition active:scale-[0.99] ${FOCUS_RING} ${
                        isSelected
                          ? 'border-teal-500 bg-teal-500/10 shadow-[0_20px_60px_rgba(13,148,136,0.18)]'
                          : 'border-white/10 bg-white/[0.03] hover:border-white/25 active:bg-white/[0.07]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          {avatarUrl ? (
                            <img
                              src={avatarUrl}
                              alt={team.teamName}
                              className="h-12 w-12 rounded-2xl border border-white/10 object-cover"
                            />
                          ) : (
                            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/10 text-sm font-black text-cyan-100">
                              {getInitials(team.teamName || team.ownerName || 'AF')}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="truncate text-sm font-bold text-white">{team.teamName}</p>
                              <ManagerRoleBadge role={team.isOrphan ? 'orphan' : team.role} />
                            </div>
                            <p className="truncate text-xs text-slate-400">{team.ownerName || 'Unassigned manager'}</p>
                          </div>
                        </div>
                        {isSelected ? (
                          <div className="rounded-full border border-teal-400/40 bg-teal-400/15 px-2 py-1 text-[11px] font-black uppercase tracking-[0.24em] text-teal-100">
                            Selected
                          </div>
                        ) : null}
                      </div>
                    </button>
                  )
                })}
              </div>

              <div className="mt-8 rounded-3xl border border-white/10 bg-black/20 p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-xs font-black uppercase tracking-[0.24em] text-slate-400">Selected team</p>
                    <p className="mt-1 text-lg font-bold text-white">{selectedTeam?.teamName ?? 'Choose a team to continue'}</p>
                  </div>
                  {!rankBlocked ? <button
                    type="button"
                    onClick={() => void handleClaim()}
                    disabled={!selectedTeam || claiming}
                    data-testid="join-claim"
                    className={`inline-flex min-h-[44px] min-w-[240px] items-center justify-center rounded-2xl border border-cyan-400/40 bg-cyan-400/15 px-5 py-3 text-sm font-semibold text-cyan-50 transition hover:border-cyan-300/60 hover:bg-cyan-400/20 active:bg-cyan-400/25 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/5 disabled:text-slate-500 ${FOCUS_RING}`}
                  >
                    {claiming ? (es ? 'Uniéndote…' : 'Claiming your team...') :
                      (es ? `Unirme con ${selectedTeam?.teamName ?? 'este equipo'}` : `That's me - Join as ${selectedTeam?.teamName ?? 'this team'} ->`)}
                  </button> : null}
                </div>
                {claimError ? (
                  <p className="mt-3 text-sm text-red-300" role="alert" data-testid="join-claim-error">
                    {claimError}
                  </p>
                ) : null}
                {rankBlocked ? (
                  <div className="mt-3">
                    <ClassGateNotice blocked={rankBlocked} token={token} />
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </div>
      {zombie ? <ZombieHowItWorks zombie={zombie} /> : null}
    </main>
  )
}
