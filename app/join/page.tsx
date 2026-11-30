'use client'

import { LeagueInviteCard } from '@/components/invite/LeagueInviteCard'
import type { InviteLeagueCard as InviteLeagueCardData } from '@/lib/league-join/inviteLeagueCard'
import { sportDisplayName } from '@/lib/league-settings-hub/sportProfile'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { inviteSeat, inviteSource, joinCallbackUrl, joinLandingHref } from '@/lib/league-join/joinLanding'
import { sendProductAnalyticsBeacon } from '@/lib/analytics/client'
import { RECAP_SHARE } from '@/lib/analytics/eventNames'
import { ClassGateNotice, isClassGateBlocked, type ClassGateBlocked } from '@/components/league-join/ClassGateNotice'
import { SurvivorJoin, type SurvivorJoinPreview } from '@/components/survivor/SurvivorJoin'
import { ZombieJoin, type ZombieJoinPreview } from '@/components/zombie/ZombieJoin'
import { SleeperTeamClaim } from '@/components/league-join/SleeperTeamClaim'
import { formatGuillotineSeatLine, type GuillotineSeatSummary } from '@/lib/guillotine/lateStartSeatMath'
import { ApprovedRequestJoin } from './ApprovedRequestJoin'

type Preview = { leagueId: string; name: string | null; sport: string; requiresPassword: boolean; survivor?: SurvivorJoinPreview | null; zombie?: ZombieJoinPreview | null; guillotineSeats?: GuillotineSeatSummary | null; card?: InviteLeagueCardData | null }


export default function JoinByCodePage() {
  const searchParams = useSearchParams()
  const codeFromUrl = searchParams?.get('code')?.trim()
  /* A private league's commissioner approved this player's Find a League request (./ApprovedRequestJoin). */
  const approvedLeagueId = searchParams?.get('approved')?.trim() || null
  const joinOnArrival = searchParams?.get('go') === '1'
  /* Where the link came from — `recap` for one shared from Chimmy's weekly recap (RecapShareButton). */
  const src = inviteSource(searchParams?.get('src'))
  /* A seat-specific link from the invite panel names the open team to take (`Roster.id`). */
  const team = inviteSeat(searchParams?.get('team'))
  const { status: authStatus } = useSession()
  /*
   * Set when the join itself answers 401. Most people opening a link someone shared from a Sleeper
   * chat are signed out, and the page used to send that 401 on to the creator-invite join, which
   * answered with its own error — so the first thing a new leaguemate saw was a failure.
   */
  const [needsSignIn, setNeedsSignIn] = useState(false)
  const autoJoined = useRef(false)
  const openCounted = useRef(false)

  const [code, setCode] = useState(codeFromUrl ?? '')
  const [password, setPassword] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewErrorCode, setPreviewErrorCode] = useState<string | null>(null)
  const [status, setStatus] = useState<'idle' | 'joining' | 'success' | 'error'>(codeFromUrl ? 'idle' : 'idle')
  const [message, setMessage] = useState<string>('')
  const [joinedLeagueId, setJoinedLeagueId] = useState<string | null>(null)
  /** A Sleeper league's member can claim their team here by proving the account, so we stay put. */
  const [sleeperClaim, setSleeperClaim] = useState(false)
  const [classBlocked, setClassBlocked] = useState<ClassGateBlocked | null>(null)

  const effectiveCode = codeFromUrl || code

  useEffect(() => {
    if (!effectiveCode) return
    let cancelled = false
    fetch(`/api/leagues/join/preview?code=${encodeURIComponent(effectiveCode)}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return
        setClassBlocked(isClassGateBlocked(data.careerBlocked) ? data.careerBlocked : null)
        if (data.leagueId && data.sport !== undefined) {
          setPreview({
            leagueId: data.leagueId,
            name: data.name ?? null,
            sport: data.sport,
            requiresPassword: !!data.requiresPassword,
            survivor: data.survivor ?? null,
            zombie: data.zombie ?? null,
            guillotineSeats: data.guillotineSeats ?? null,
          })
          setPreviewError(typeof data.error === 'string' ? data.error : null)
          setPreviewErrorCode(typeof data.errorCode === 'string' ? data.errorCode : null)
          // Set growth attribution cookie so signup can attribute to league_invite (PROMPT 291)
          fetch(`/api/viral/context?type=league_invite&code=${encodeURIComponent(effectiveCode)}`, { credentials: 'include' }).catch(() => {})
        } else {
          setPreview(null)
          setPreviewError(typeof data.error === 'string' ? data.error : null)
          setPreviewErrorCode(typeof data.errorCode === 'string' ? data.errorCode : null)
        }
      })
      .catch(() => {
        if (!cancelled) setPreview(null)
      })
    return () => { cancelled = true }
  }, [effectiveCode])

  const join = useCallback(
    (submitCode?: string, submitPassword?: string) => {
      const c = (submitCode ?? effectiveCode)?.trim()
      if (!c) {
        setStatus('error')
        setMessage('Enter an invite code')
        return
      }
      setStatus('joining')
      const body = { code: c, password: (submitPassword ?? password)?.trim() || undefined, rosterId: team ?? undefined }

      fetch('/api/leagues/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
        .then(async (res) => ({ httpStatus: res.status, data: await res.json().catch(() => ({})) }))
        .then(({ httpStatus, data }) => {
          if (httpStatus === 401) {
            setNeedsSignIn(true)
            setStatus('idle')
            return null
          }
          if (data.success) {
            setStatus('success')
            setJoinedLeagueId(data.leagueId)
            sendProductAnalyticsBeacon(RECAP_SHARE.INVITE_JOINED, {
              leagueId: data.leagueId,
              src,
              memberOnly: Boolean(data.memberOnly),
              alreadyMember: Boolean(data.alreadyMember),
            })
            if (data.memberOnly && data.sleeperClaim) {
              setSleeperClaim(true)
              setMessage(data.alreadyMember ? 'You are already in this league.' : 'You’re in.')
              return null
            }
            setMessage(
              data.memberOnly
                ? data.alreadyMember
                  ? 'You are already in this league. Opening the league chat…'
                  : 'You’re in. Opening the league chat…'
                : data.alreadyMember
                  ? 'You are already in this league.'
                  : 'You joined the league.',
            )
            if (data.leagueId && !data.creatorLeagueId) {
              setTimeout(() => {
                window.location.href = joinLandingHref(data)
              }, 1500)
            }
            return null
          }
          // Outside the league's division band (ADR F2.10a): say so and offer the request, rather
          // than falling through to the creator-invite lookup, which reports a misleading error.
          if (isClassGateBlocked(data)) {
            setClassBlocked(data)
            setStatus('error')
            setMessage(typeof data.error === 'string' ? data.error : '')
            return
          }
          /*
           * The code matched a league that said no — full, drafted, link turned off, password. Show
           * that answer. Only a code no league knows (404) may be a creator-league invite; trying
           * the creator join for the rest replaced a clear refusal with "Invalid code".
           */
          if (httpStatus !== 404 && typeof data.error === 'string' && data.error) {
            setStatus('error')
            setMessage(data.error)
            return null
          }
          return fetch('/api/creator-invites/join', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: c }),
          }).then((r) => r.json())
        })
        .then((data) => {
          if (!data) return
          if (data.success) {
            setStatus('success')
            setMessage(data.creatorLeagueId ? 'You joined the league.' : 'Invite applied.')
            if (data.creatorLeagueId) {
              window.location.href = `/creator/leagues/${data.creatorLeagueId}`
            }
          } else {
            setStatus('error')
            setMessage(data.error || 'Invalid code or could not join')
          }
        })
        .catch(() => {
          setStatus('error')
          setMessage('Something went wrong')
        })
    },
    [effectiveCode, password, src, team]
  )

  /*
   * One open per visit, once the league is known and we know whether they are signed in. The return
   * from signing in (`go=1`) counts again as `returning`, so first opens are those without it.
   */
  useEffect(() => {
    if (openCounted.current || !codeFromUrl || !preview?.leagueId || authStatus === 'loading') return
    openCounted.current = true
    sendProductAnalyticsBeacon(RECAP_SHARE.INVITE_OPEN, {
      leagueId: preview.leagueId,
      src,
      signedIn: authStatus === 'authenticated',
      returning: joinOnArrival,
    })
  }, [authStatus, codeFromUrl, joinOnArrival, preview?.leagueId, src, team])

  /* Back from signing in with `go=1`: join at once, once. A password-protected league still asks. */
  useEffect(() => {
    if (autoJoined.current || !joinOnArrival || !codeFromUrl || classBlocked) return
    if (authStatus !== 'authenticated' || !preview || preview.requiresPassword || previewError) return
    if (status !== 'idle') return
    autoJoined.current = true
    join(codeFromUrl, '')
  }, [authStatus, classBlocked, codeFromUrl, join, joinOnArrival, preview, previewError, status])

  if (classBlocked) {
    return (
      <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
        <div className="max-w-md mx-auto px-4 w-full">
          <h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>
            Request to join
          </h1>
          {preview?.name && (
            <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
              {preview.name} · {sportDisplayName(preview.sport) ?? preview.sport}
            </p>
          )}
          <ClassGateNotice blocked={classBlocked} code={effectiveCode} tone="theme" />
        </div>
      </div>
    )
  }

  if (approvedLeagueId && !codeFromUrl) {
    return <ApprovedRequestJoin leagueId={approvedLeagueId} />
  }

  if (codeFromUrl && preview?.zombie && !previewError) {
    return <ZombieJoin
      leagueName={preview.name ?? 'Zombie League'}
      sport={preview.sport}
      zombie={preview.zombie}
      authStatus={authStatus}
      needsSignIn={needsSignIn}
      callbackUrl={joinCallbackUrl(codeFromUrl, src, team)}
      requiresPassword={preview.requiresPassword}
      password={password}
      onPasswordChange={setPassword}
      onJoin={() => join(codeFromUrl, password)}
      status={status}
      message={message}
      joinedLeagueId={joinedLeagueId}
    />
  }

  if (codeFromUrl && preview?.survivor && !previewError) {
    return <SurvivorJoin
      leagueName={preview.name ?? 'Survivor League'}
      sport={preview.sport}
      survivor={preview.survivor}
      authStatus={authStatus}
      needsSignIn={needsSignIn}
      callbackUrl={joinCallbackUrl(codeFromUrl, src, team)}
      requiresPassword={preview.requiresPassword}
      password={password}
      onPasswordChange={setPassword}
      onJoin={() => join(codeFromUrl, password)}
      status={status}
      message={message}
      joinedLeagueId={joinedLeagueId}
    />
  }

  if (codeFromUrl && preview && !previewError && status === 'idle' && (authStatus === 'unauthenticated' || needsSignIn)) {
    const callbackUrl = joinCallbackUrl(codeFromUrl, src, team)
    return (
      <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
        <div className="max-w-md mx-auto px-4 w-full" data-testid="league-join-signin">
          {preview.card ? (
            <div className="mb-4"><LeagueInviteCard name={preview.name} sport={preview.sport} card={preview.card} /></div>
          ) : (
            <h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>
              {preview.name ? `Join ${preview.name}` : 'Join this league'}
            </h1>
          )}
          <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
            Sign in or create a free account to join the league chat and get each week’s recap.
          </p>
          <div className="grid gap-2">
            <Link
              href={`/signup?callbackUrl=${encodeURIComponent(callbackUrl)}`}
              className="w-full rounded-lg bg-cyan-600 px-4 py-2 text-center text-sm font-medium text-white hover:bg-cyan-500"
            >
              Create account &amp; join
            </Link>
            <Link
              href={`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`}
              className="w-full rounded-lg border px-4 py-2 text-center text-sm font-medium"
              style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
            >
              I have an account — sign in
            </Link>
          </div>
        </div>
      </div>
    )
  }


  if (codeFromUrl && preview && !preview.requiresPassword && status === 'idle' && !previewError) {
    return (
      <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
        <div className="max-w-md mx-auto px-4 w-full">
          {preview.card ? (
            <div className="mb-4"><LeagueInviteCard name={preview.name} sport={preview.sport} card={preview.card} /></div>
          ) : (
            <>
              <h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>
                Join league
              </h1>
              {preview.name && (
                <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
                  {preview.name} · {sportDisplayName(preview.sport) ?? preview.sport}
                </p>
              )}
            </>
          )}
          {preview.guillotineSeats ? (
            <p className="text-xs mb-4" style={{ color: 'var(--muted)' }} data-testid="guillotine-seat-line">
              {formatGuillotineSeatLine(preview.guillotineSeats)}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => join(codeFromUrl, '')}
            data-testid="league-join-button"
            className="w-full rounded-lg bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-500"
          >
            Join league
          </button>
        </div>
      </div>
    )
  }

  if (!codeFromUrl && !code) {
    return (
      <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
        <div className="max-w-md mx-auto px-4 w-full">
          <h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>
            Join a league
          </h1>
          <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
            Enter the invite code from your invite link. You can also use a link like /join?code=ABC12345
          </p>
          <div className="space-y-2">
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Invite code"
              className="w-full rounded border border-white/20 bg-black/40 px-3 py-2 text-white"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password (if required)"
              className="w-full rounded border border-white/20 bg-black/40 px-3 py-2 text-white"
            />
            <button
              type="button"
              onClick={() => join(code, password)}
              data-testid="league-join-button"
              className="w-full rounded-lg bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-500"
            >
              Join
            </button>
          </div>
          <p className="mt-4 text-xs" style={{ color: 'var(--muted)' }}>
            <Link href="/creators" className="underline">
              Browse creator leagues
            </Link>
          </p>
        </div>
      </div>
    )
  }

  if (preview?.requiresPassword && status === 'idle') {
    return (
      <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
        <div className="max-w-md mx-auto px-4 w-full">
          <h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>
            Join league
          </h1>
          {preview.name && (
            <p className="text-sm mb-2" style={{ color: 'var(--muted)' }}>
              {preview.name} · {sportDisplayName(preview.sport) ?? preview.sport}
            </p>
          )}
          <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
            This league is password protected. Enter the password to join.
          </p>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="League password"
            className="w-full rounded border border-white/20 bg-black/40 px-3 py-2 text-white mb-2"
          />
          <button
            type="button"
            onClick={() => join(effectiveCode, password)}
            data-testid="league-join-button"
            className="w-full rounded-lg bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-500"
          >
            Join
          </button>
        </div>
      </div>
    )
  }

  if (preview && previewError && status === 'idle' && codeFromUrl) {
    return (
      <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
        <div className="max-w-md mx-auto px-4 w-full">
          <h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>
            Join league
          </h1>
          {preview.name && (
            <p className="text-sm mb-2" style={{ color: 'var(--muted)' }}>
              {preview.name} · {sportDisplayName(preview.sport) ?? preview.sport}
            </p>
          )}
          <p
            className="text-sm mb-4"
            style={{ color: previewErrorCode === 'EXPIRED' ? 'var(--destructive)' : 'var(--muted)' }}
            data-testid="league-join-preview-error"
          >
            {previewError}
          </p>
          <Link href="/join" className="text-sm underline" style={{ color: 'var(--accent)' }}>
            Try another invite code
          </Link>
        </div>
      </div>
    )
  }

  if (codeFromUrl && !preview && !previewError && status === 'idle') {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ color: 'var(--muted)' }}>
        Loading…
      </div>
    )
  }

  if (previewError && !preview && status === 'idle' && codeFromUrl) {
    return (
      <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
        <div className="max-w-md mx-auto px-4 text-center">
          <p className="text-sm mb-4" style={{ color: 'var(--destructive)' }}>
            {previewError}
          </p>
          <p className="text-sm mb-2" style={{ color: 'var(--muted)' }}>
            You can still try joining (e.g. creator league).
          </p>
          <button
            type="button"
            onClick={() => join(codeFromUrl, '')}
            data-testid="league-join-button"
            className="rounded-lg bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-500"
          >
            Try join
          </button>
          <p className="mt-4">
            <Link href="/creators" className="text-sm underline" style={{ color: 'var(--accent)' }}>
              Browse creators
            </Link>
          </p>
        </div>
      </div>
    )
  }

  if (status === 'joining') {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ color: 'var(--muted)' }}>
        Joining…
      </div>
    )
  }

  if (status === 'success' && sleeperClaim && joinedLeagueId) {
    return (
      <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
        <div className="max-w-md mx-auto px-4 w-full py-8" data-testid="league-join-member">
          <h1 className="text-xl font-bold mb-1" style={{ color: 'var(--text)' }}>
            {message}
          </h1>
          <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
            {preview?.name ? `${preview.name}'s` : 'The league'} chat and weekly recaps are yours now.
          </p>
          <Link
            href={joinLandingHref({ leagueId: joinedLeagueId, memberOnly: true })}
            className="block w-full rounded-lg bg-cyan-600 px-4 py-2 text-center text-sm font-medium text-white hover:bg-cyan-500 mb-4"
          >
            Open the league chat
          </Link>
          <SleeperTeamClaim leagueId={joinedLeagueId} />
        </div>
      </div>
    )
  }

  if (status === 'success') {
    return (
      <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
        <div className="max-w-md mx-auto px-4 text-center">
          <p className="text-sm font-medium mb-4" style={{ color: 'var(--text)' }}>
            {message}
          </p>
          {joinedLeagueId && (
            <Link
              href={`/league/${joinedLeagueId}`}
              className="inline-block rounded-lg bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-500"
            >
              Open league
            </Link>
          )}
          <p className="mt-4">
            <Link href="/app" className="text-sm underline" style={{ color: 'var(--accent)' }}>
              Dashboard
            </Link>
            {' · '}
            <Link href="/creators" className="text-sm underline" style={{ color: 'var(--accent)' }}>
              Creators
            </Link>
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
      <div className="max-w-md mx-auto px-4 text-center">
        <p className="text-sm mb-4" style={{ color: 'var(--destructive)' }}>
          {message}
        </p>
        <Link href="/join" className="text-sm underline" style={{ color: 'var(--accent)' }}>
          Try another code
        </Link>
        <p className="mt-4">
          <Link href="/creators" className="text-sm underline" style={{ color: 'var(--accent)' }}>
            Browse creators
          </Link>
        </p>
      </div>
    </div>
  )
}
