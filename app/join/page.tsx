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
import { ImportedTeamPick } from '@/components/league-join/ImportedTeamPick'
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
  /**
   * The league was brought over from another platform and none of its open teams matched this
   * person by name, so they are a member with no team yet: they pick theirs here, now.
   */
  const [teamPick, setTeamPick] = useState(false)

  /*
   * Only a code in the URL is looked up. The box on the code-entry screen is a draft until Continue,
   * which goes to /join?code=…: every keystroke used to count as "a code", fetch a preview and
   * drop the person off the entry screen onto an empty error.
   */
  const effectiveCode = codeFromUrl || ''

  /* A different code (or none) is a fresh visit: nothing from the last attempt carries over. */
  const lastCode = useRef(codeFromUrl)
  useEffect(() => {
    if (lastCode.current === codeFromUrl) return
    lastCode.current = codeFromUrl
    setStatus('idle')
    setMessage('')
    setCode(codeFromUrl ?? '')
    setPreview(null)
    setPreviewError(null)
    setPreviewErrorCode(null)
    setPassword('')
    setTeamPick(false)
    setSleeperClaim(false)
    setJoinedLeagueId(null)
  }, [codeFromUrl])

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
            card: data.card ?? null,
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
        // No answer is not "still loading": this used to leave "Loading…" up for good.
        if (cancelled) return
        setPreview(null)
        setPreviewError("We couldn't check that code. Check your connection and try again.")
        setPreviewErrorCode('NETWORK')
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
            if (data.claimPrompt) {
              setTeamPick(true)
              setMessage('You’re in.')
              return null
            }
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
            Sign in or create a free account to join.
          </p>
          <div className="grid gap-2">
            <Link
              href={`/signup?callbackUrl=${encodeURIComponent(callbackUrl)}`}
              className="w-full rounded-lg inline-flex min-h-11 items-center justify-center bg-violet-600 px-4 text-center text-sm font-medium text-white hover:bg-violet-700 active:bg-violet-800"
            >
              Create account &amp; join
            </Link>
            <Link
              href={`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border px-4 text-center text-sm font-medium"
              style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
            >
              Sign in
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
            className="w-full rounded-lg inline-flex min-h-11 items-center justify-center bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-700 active:bg-violet-800"
          >
            Join league
          </button>
        </div>
      </div>
    )
  }

  /*
   * The code box. Shown with no code, and again — with the problem under it — when a code cannot be used,
   * so a mistyped code is one edit away instead of a dead end with a retry of the same code.
   */
  const codeForm = (error: string | null) => {
    const typed = code.trim()
    const next = () => {
      if (typed) window.location.assign(`/join?code=${encodeURIComponent(typed)}`)
    }
    return (
      <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
        <form
          className="max-w-md mx-auto px-4 w-full"
          onSubmit={(e) => {
            e.preventDefault()
            next()
          }}
        >
          <h1 className="text-xl font-bold mb-2" style={{ color: 'var(--text)' }}>
            Join a league
          </h1>
          <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
            Enter the invite code from your commissioner.
          </p>
          <div className="space-y-2">
            <label htmlFor="join-code" className="block text-sm font-semibold" style={{ color: 'var(--text)' }}>
              Invite code
            </label>
            <input
              id="join-code"
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. AB12CD"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'join-code-error' : undefined}
              autoCapitalize="characters"
              autoComplete="off"
              enterKeyHint="go"
              className="min-h-11 w-full rounded border border-white/20 bg-black/40 px-3 text-white"
              data-testid="league-join-code"
            />
            {error ? (
              <p id="join-code-error" role="alert" className="text-sm" style={{ color: 'var(--color-danger)' }} data-testid="league-join-code-error">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={!typed}
              data-testid="league-join-continue"
              className="w-full rounded-lg inline-flex min-h-11 items-center justify-center bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-700 active:bg-violet-800 disabled:opacity-50"
            >
              Continue
            </button>
          </div>
          {error && codeFromUrl ? (
            // A creator's invite code has no league to preview, so it can still be worth a try as it is.
            <button
              type="button"
              onClick={() => join(codeFromUrl, '')}
              data-testid="league-join-button"
              className="mt-4 min-h-11 w-full text-center text-sm underline underline-offset-4"
              style={{ color: 'var(--muted)' }}
            >
              Join with this code anyway
            </button>
          ) : null}
        </form>
      </div>
    )
  }

  if (!codeFromUrl) return codeForm(null)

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
            className="mb-2 min-h-11 w-full rounded border border-white/20 bg-black/40 px-3 text-white"
          />
          <button
            type="button"
            onClick={() => join(effectiveCode, password)}
            data-testid="league-join-button"
            className="w-full rounded-lg inline-flex min-h-11 items-center justify-center bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-700 active:bg-violet-800"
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

  if (previewError && !preview && status === 'idle' && codeFromUrl) return codeForm(previewError)

  if (status === 'joining') {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ color: 'var(--muted)' }}>
        Joining…
      </div>
    )
  }

  if (status === 'success' && teamPick && joinedLeagueId) {
    return (
      <div className="min-h-screen flex items-center justify-center mode-surface mode-readable">
        <div className="max-w-md mx-auto px-4 w-full py-8" data-testid="league-join-team-pick">
          <h1 className="text-xl font-bold mb-1" style={{ color: 'var(--text)' }}>
            Which team is yours?
          </h1>
          <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
            {preview?.name ? `You’re in ${preview.name}.` : 'You’re in.'} Pick your team to finish.
          </p>
          <ImportedTeamPick
            leagueId={joinedLeagueId}
            onDone={() => {
              window.location.href = joinLandingHref({ leagueId: joinedLeagueId })
            }}
          />
        </div>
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
            className="block w-full rounded-lg inline-flex min-h-11 items-center justify-center bg-violet-600 px-4 text-center text-sm font-medium text-white hover:bg-violet-700 active:bg-violet-800 mb-4"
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
              className="inline-block rounded-lg inline-flex min-h-11 items-center justify-center bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-700 active:bg-violet-800"
            >
              Open league
            </Link>
          )}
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
      </div>
    </div>
  )
}
