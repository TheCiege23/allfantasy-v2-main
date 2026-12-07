'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { InvitePreviewCard } from '@/components/invite'
import { AndroidInviteAppPrompt } from '@/components/league-join/AndroidInviteAppPrompt'
import { IosInviteAppPrompt } from '@/components/league-join/IosInviteAppPrompt'
import { loginUrlWithIntent, signupUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import type { InvitePreviewDto, InvitePreviewStatus } from '@/lib/invite-engine/types'
import { canonicalizeProductRoute } from '@/lib/routing/canonicalizeProductRoute'
import { ClassGateNotice, isClassGateBlocked, type ClassGateBlocked } from '@/components/league-join/ClassGateNotice'

type Preview = InvitePreviewDto & { careerBlocked?: ClassGateBlocked | null }
type JoinResult =
  | { kind: 'joining' | 'joined' | 'unreachable' }
  | { kind: 'blocked'; blocked: ClassGateBlocked }
  | { kind: 'unavailable'; status: InvitePreviewStatus }

const JOIN_INTENT_KEY = 'af.invite.join'

const statusCopy: Record<Exclude<InvitePreviewStatus, 'valid'>, [string, string]> = {
  expired: ['This invite expired. Ask the person who invited you for a new link.', 'Esta invitación caducó. Pide un enlace nuevo a quien te invitó.'],
  max_used: ['This invite has no uses left. Ask the person who invited you for a new link.', 'Esta invitación ya no se puede usar. Pide un enlace nuevo a quien te invitó.'],
  invalid: ['This link is unavailable. Ask the person who invited you for a new link.', 'Este enlace no está disponible. Pide un enlace nuevo a quien te invitó.'],
  full: ['All teams are taken. Ask the commissioner about an open spot.', 'Todos los equipos están ocupados. Pregunta a la persona que dirige la liga si hay una plaza libre.'],
  already_member: ['You’re already a member.', 'Ya eres parte de la liga.'],
  already_redeemed: ['You’ve already used this invite.', 'Ya usaste esta invitación.'],
  pending_review: ['The commissioner needs to review your request before you can join.', 'La persona que dirige la liga debe revisar tu solicitud antes de que puedas unirte.'],
}

const unavailableErrors = new Map<string, InvitePreviewStatus>([
  ['Invite expired', 'expired'],
  ['Invite limit reached', 'max_used'],
  ['League is full', 'full'],
  ['Invite no longer valid', 'invalid'],
  ['Invite link is disabled', 'invalid'],
  ['Invalid or expired invite', 'invalid'],
])

function rememberJoin(code: string) {
  try {
    window.sessionStorage.setItem(JOIN_INTENT_KEY, code)
  } catch {
    // The manual Join button still works in browsers with storage disabled.
  }
}

function consumeJoin(code: string) {
  try {
    if (window.sessionStorage.getItem(JOIN_INTENT_KEY) !== code) return false
    window.sessionStorage.removeItem(JOIN_INTENT_KEY)
    return true
  } catch {
    return false
  }
}

export default function AcceptInvitePage() {
  const code = useSearchParams()?.get('code')?.trim() ?? ''
  const { status: sessionStatus } = useSession()
  const es = useOptionalLanguage().language === 'es'
  const [read, setRead] = useState<{ code: string; preview: Preview | null } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [join, setJoin] = useState<{ code: string; value: JoinResult } | null>(null)
  const joiningCode = useRef<string | null>(null)

  const preview = read?.code === code ? read.preview : null
  const result = join?.code === code ? join.value : null
  const callbackUrl = `/invite/accept?code=${encodeURIComponent(code)}`
  const canJoin = preview?.status === 'valid' && !preview.isFull && !preview.expired && !preview.careerBlocked

  useEffect(() => {
    if (!code) return
    const request = new AbortController()
    fetch(`/api/invite/preview?code=${encodeURIComponent(code)}`, { signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Invite preview unavailable')
        const data = await response.json()
        if (!request.signal.aborted) setRead({ code, preview: data.ok ? data.preview : null })
      })
      .catch(() => {
        if (!request.signal.aborted) setRead({ code, preview: null })
      })
    return () => request.abort()
  }, [attempt, code])

  const submit = useCallback(async () => {
    if (!code || joiningCode.current === code) return
    joiningCode.current = code
    setJoin({ code, value: { kind: 'joining' } })
    let navigating = false
    try {
      const response = await fetch('/api/invite/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      })
      const data = await response.json().catch(() => null)
      if (response.status === 401) {
        rememberJoin(code)
        window.location.assign(loginUrlWithIntent(callbackUrl))
        navigating = true
      } else if (response.ok && data?.ok) {
        if (data.pendingReview) {
          setJoin({ code, value: { kind: 'unavailable', status: 'pending_review' } })
        } else {
          setJoin({ code, value: { kind: 'joined' } })
          if (data.destinationHref) {
            window.location.assign(canonicalizeProductRoute(data.destinationHref))
            navigating = true
          }
        }
      } else if (isClassGateBlocked(data)) {
        setJoin({ code, value: { kind: 'blocked', blocked: data } })
      } else {
        const status = unavailableErrors.get(data?.error)
        setJoin({ code, value: status ? { kind: 'unavailable', status } : { kind: 'unreachable' } })
      }
    } catch {
      setJoin({ code, value: { kind: 'unreachable' } })
    } finally {
      if (!navigating && joiningCode.current === code) joiningCode.current = null
    }
  }, [callbackUrl, code])

  useEffect(() => {
    if (sessionStatus !== 'authenticated' || !preview || preview.inviteType !== 'league') return
    if (consumeJoin(code) && canJoin) void submit()
  }, [canJoin, code, preview, sessionStatus, submit])

  const home = es ? 'Volver a AllFantasy' : 'Back to AllFantasy'
  const retry = es ? 'Intentar de nuevo' : 'Try again'
  const goHome = <Link href="/" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">{home}</Link>
  const loading = code && read?.code !== code
  const invalid = !code || preview?.status === 'invalid'
  if (loading || invalid || !preview) {
    return (
      <main className="mode-surface mode-readable flex min-h-screen items-center justify-center px-4">
        <div className="max-w-sm text-center">
          {loading ? (
            <p role="status">{es ? 'Cargando invitación…' : 'Loading invite…'}</p>
          ) : invalid ? (
            <>
              <h1 className="mb-2 text-lg font-semibold">{es ? 'Abre tu invitación' : 'Open your invite'}</h1>
              <p className="text-sm" style={{ color: 'var(--muted)' }}>
                {code ? statusCopy.invalid[es ? 1 : 0] : es ? 'Abre el enlace que te enviaron.' : 'Open the link you received.'}
              </p>
              {goHome}
            </>
          ) : (
            <>
              <h1 className="mb-2 text-lg font-semibold">{es ? 'No se pudo cargar la invitación' : 'Could not load the invite'}</h1>
              <button
                type="button"
                onClick={() => { setRead(null); setAttempt((value) => value + 1) }}
                className="min-h-11 rounded-lg border px-4 text-sm font-semibold"
              >
                {retry}
              </button>
            </>
          )}
        </div>
      </main>
    )
  }

  const status = result?.kind === 'unavailable' ? result.status : preview.status
  const blocked = result?.kind === 'blocked' ? result.blocked : preview.careerBlocked
  const isLeague = preview.inviteType === 'league'
  const isGuest = sessionStatus === 'unauthenticated'
  const showAccept = canJoin && status === 'valid' && !blocked && result?.kind !== 'joined'
  const inviter = preview.createdByLabel
  const notice = status !== 'valid' ? statusCopy[status]?.[es ? 1 : 0] : inviter
    ? (es ? `${inviter} te invitó.` : `${inviter} invited you.`)
    : null
  const title = status === 'pending_review'
    ? (es ? 'Solicitud enviada' : 'Request sent')
    : preview.title
  const openLabel = es ? (isLeague ? 'Abrir liga' : 'Continuar') : preview.destinationLabel ?? 'Continue'
  const destination = !isGuest && preview.destinationHref && (status === 'already_member' || status === 'already_redeemed')
    ? { href: canonicalizeProductRoute(preview.destinationHref), label: openLabel }
    : undefined

  function handleAccept() {
    if (sessionStatus === 'authenticated') {
      void submit()
    } else if (isGuest) {
      if (isLeague) rememberJoin(code)
      window.location.assign(loginUrlWithIntent(callbackUrl))
    }
  }

  let acceptLabel = es ? 'Aceptar invitación' : 'Accept invite'
  if (sessionStatus === 'loading') acceptLabel = es ? 'Cargando cuenta…' : 'Loading account…'
  else if (result?.kind === 'joining') acceptLabel = es ? 'Uniéndote…' : 'Joining…'
  else if (isGuest) acceptLabel = isLeague
    ? (es ? 'Inicia sesión para unirte' : 'Sign in to join')
    : (es ? 'Inicia sesión para aceptar' : 'Sign in to accept')
  else if (isLeague) acceptLabel = es ? 'Unirme a la liga' : 'Join league'

  return (
    <main className="mode-surface mode-readable min-h-screen">
      <div className="mx-auto max-w-lg px-4 py-8 sm:py-12">
        <InvitePreviewCard
          title={title}
          description={status === 'pending_review' ? null : preview.description}
          sport={status === 'pending_review' ? null : preview.sport}
          memberCount={status === 'pending_review' ? null : preview.memberCount}
          maxMembers={preview.maxMembers}
          expiresAt={status === 'pending_review' ? null : preview.expiresAt}
          notice={notice}
          noticeTestId={status === 'expired' || status === 'max_used' ? 'invite-expired-state' : undefined}
          destination={destination}
          acceptLabel={acceptLabel}
          acceptDisabled={sessionStatus === 'loading' || result?.kind === 'joining'}
          onAccept={showAccept ? handleAccept : undefined}
        />
        {blocked ? <ClassGateNotice blocked={blocked} code={code} tone="theme" /> : null}
        {result?.kind === 'unreachable' ? (
          <p role="alert" className="mt-3 text-center text-sm" style={{ color: 'var(--destructive)' }}>
            {es ? 'No se pudo aceptar la invitación. Inténtalo de nuevo.' : 'Could not accept the invite. Try again.'}
          </p>
        ) : null}
        {result?.kind === 'joined' ? (
          <p role="status" className="mt-3 text-center text-sm">
            {es ? 'Invitación aceptada.' : 'Invite accepted.'}
          </p>
        ) : null}

        {isGuest && showAccept ? (
          <div className="mt-2 text-center text-sm">
            <Link
              href={signupUrlWithIntent(callbackUrl)}
              onClick={() => { if (isLeague) rememberJoin(code) }}
              className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
              data-testid="invite-accept-signup-link"
            >
              {es ? 'Crea una cuenta' : 'Create an account'}
            </Link>
          </div>
        ) : null}
        {isLeague && showAccept ? (
          <>
            <AndroidInviteAppPrompt />
            <IosInviteAppPrompt />
          </>
        ) : null}
        <div className="mt-2 text-center">{goHome}</div>
      </div>
    </main>
  )
}
