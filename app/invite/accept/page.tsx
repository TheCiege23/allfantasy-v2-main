'use client'

import { useEffect, useMemo, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { InvitePreviewCard } from '@/components/invite'
import { signupUrlWithIntent } from '@/lib/auth/auth-intent-resolver'
import { canonicalizeProductRoute } from '@/lib/routing/canonicalizeProductRoute'
import { ClassGateNotice, isClassGateBlocked, type ClassGateBlocked } from '@/components/league-join/ClassGateNotice'

interface Preview {
  inviteType: string
  token: string
  title: string
  description: string | null
  targetId: string | null
  targetName: string | null
  sport: string | null
  memberCount: number | null
  maxMembers: number | null
  isFull: boolean
  expired: boolean
  expiresAt: string | null
  status: string
  statusReason: string | null
  destinationHref: string | null
  destinationLabel: string | null
  createdByLabel: string | null
  careerBlocked?: ClassGateBlocked | null
}

export default function AcceptInvitePage() {
  const searchParams = useSearchParams()
  const code = searchParams?.get('code')?.trim() ?? ''
  const { data: session, status: sessionStatus } = useSession()
  const es = useOptionalLanguage().language === 'es'

  const [preview, setPreview] = useState<Preview | null>(null)
  const [previewRead, setPreviewRead] = useState<{ code: string; failed: boolean } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [accepting, setAccepting] = useState(false)
  const [result, setResult] = useState<{
    ok: boolean
    targetId?: string
    inviteType?: string
    destinationHref?: string | null
    error?: string
    classBlocked?: ClassGateBlocked
  } | null>(null)

  useEffect(() => {
    if (!code) return
    const request = new AbortController()
    fetch(`/api/invite/preview?code=${encodeURIComponent(code)}`, { signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Invite preview is unavailable')
        return response.json()
      })
      .then((data) => {
        if (request.signal.aborted) return
        setPreview(data.ok ? data.preview : null)
        setPreviewRead({ code, failed: false })
      })
      .catch(() => {
        if (request.signal.aborted) return
        setPreview(null)
        setPreviewRead({ code, failed: true })
      })
    return () => request.abort()
  }, [attempt, code])

  const retryPreview = () => {
    setPreviewRead(null)
    setAttempt((value) => value + 1)
  }

  const callbackUrl = useMemo(() => {
    if (!code) return '/invite/accept'
    return `/invite/accept?code=${encodeURIComponent(code)}`
  }, [code])

  const handleAccept = () => {
    if (!code) return
    if (!session?.user) {
      window.location.href = `/login?callbackUrl=${encodeURIComponent(callbackUrl)}`
      return
    }

    setAccepting(true)
    setResult(null)
    fetch('/api/invite/accept', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    })
      .then((response) =>
        response
          .json()
          .then((data) => ({ ok: response.ok, status: response.status, data }))
      )
      .then(({ ok, data }) => {
        if (ok && data.ok) {
          setResult({
            ok: true,
            targetId: data.targetId,
            inviteType: data.inviteType,
            destinationHref: data.destinationHref,
          })
          if (data.destinationHref) {
            window.location.href = canonicalizeProductRoute(data.destinationHref)
            return
          }
        } else {
          if (isClassGateBlocked(data)) {
            setResult({ ok: false, classBlocked: data })
            return
          }
          setResult({ ok: false, error: data.error ?? 'Could not accept invite' })
          setAttempt((value) => value + 1)
        }
      })
      .catch(() => setResult({ ok: false, error: 'Something went wrong' }))
      .finally(() => setAccepting(false))
  }

  if (code && previewRead?.code !== code) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ color: 'var(--muted)' }}>
        <p role="status">{es ? 'Cargando invitación…' : 'Loading invite…'}</p>
      </div>
    )
  }

  if (!code) {
    return (
      <div className="min-h-screen mode-surface mode-readable flex items-center justify-center">
        <div className="max-w-md mx-auto px-4 text-center">
          <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
            {es ? 'Abre el enlace que te enviaron para aceptar la invitación.' : 'Open the link you received to accept your invite.'}
          </p>
          <Link href="/" className="text-sm font-medium" style={{ color: 'var(--accent)' }}>
            Go home
          </Link>
        </div>
      </div>
    )
  }

  if (previewRead?.failed) {
    return (
      <main className="min-h-screen mode-surface mode-readable flex items-center justify-center px-4">
        <div className="max-w-md text-center">
          <h1 className="mb-2 text-lg font-semibold">{es ? 'No se pudo cargar la invitación' : 'Could not load the invite'}</h1>
          <button type="button" onClick={retryPreview} className="min-h-11 rounded-lg border px-4 text-sm font-semibold">
            {es ? 'Intentar de nuevo' : 'Try again'}
          </button>
        </div>
      </main>
    )
  }

  if (!preview || preview.status === 'invalid') {
    return (
      <div className="min-h-screen mode-surface mode-readable flex items-center justify-center">
        <div className="max-w-md mx-auto px-4 text-center">
          <h1 className="text-lg font-semibold mb-2" style={{ color: 'var(--text)' }}>
            Invalid invite
          </h1>
          <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>
            This invite link is not valid or is no longer available.
          </p>
          <Link href="/" className="text-sm font-medium" style={{ color: 'var(--accent)' }}>
            Go home
          </Link>
        </div>
      </div>
    )
  }

  const careerBlocked = result?.classBlocked ?? preview.careerBlocked
  const acceptLabel =
    sessionStatus === 'loading'
      ? (es ? 'Cargando cuenta…' : 'Loading account…')
      : session?.user
        ? accepting
          ? (es ? 'Aceptando…' : 'Accepting…')
          : (es ? 'Aceptar invitación' : 'Accept invite')
        : (es ? 'Inicia sesión para aceptar' : 'Sign in to accept invite')

  return (
    <div className="min-h-screen mode-surface mode-readable">
      <div className="max-w-lg mx-auto px-4 py-12">
        <InvitePreviewCard
          titleAs="h1"
          title={preview.title}
          description={preview.description}
          targetName={preview.targetName}
          sport={preview.sport}
          memberCount={preview.memberCount}
          maxMembers={preview.maxMembers}
          isFull={preview.isFull}
          expired={preview.expired}
          expiresAt={preview.expiresAt}
          status={preview.status}
          statusReason={preview.statusReason}
          inviteType={preview.inviteType}
          destinationHref={preview.destinationHref}
          destinationLabel={preview.destinationLabel}
          createdByLabel={preview.createdByLabel}
          acceptLabel={acceptLabel}
          acceptDisabled={accepting || Boolean(result?.ok) || sessionStatus === 'loading'}
          onAccept={careerBlocked ? null : handleAccept}
        />

        {preview.status === 'expired' || preview.status === 'max_used' ? (
          <p data-testid="invite-expired-state" className="mt-4 text-center text-sm" style={{ color: 'var(--muted)' }}>
            {es ? 'Pide a quien te invitó que te envíe un enlace nuevo.' : 'Ask the person who invited you for a new link.'}
          </p>
        ) : null}

        {careerBlocked ? (
          <div className="mt-4">
            <ClassGateNotice blocked={careerBlocked} code={code} tone="theme" />
          </div>
        ) : null}

        {result && !careerBlocked && (
          <div
            className="mt-4 rounded-xl border p-4"
            style={{
              borderColor: result.ok ? 'var(--accent)' : 'var(--destructive)',
              background: result.ok
                ? 'color-mix(in srgb, var(--accent) 15%, transparent)'
                : 'color-mix(in srgb, var(--destructive) 15%, transparent)',
            }}
          >
            {result.ok ? (
              <p className="text-sm font-medium" style={{ color: 'var(--text)' }}>
                {es ? 'Invitación aceptada.' : 'Invite accepted.'}
              </p>
            ) : (
              <p className="text-sm" style={{ color: 'var(--destructive)' }}>
                {result.error}
              </p>
            )}
          </div>
        )}

        {!session?.user && sessionStatus !== 'loading' && preview.status === 'valid' && !preview.isFull && !preview.expired && (
          <div className="mt-4 space-y-2 text-center text-sm" style={{ color: 'var(--muted)' }}>
            <p>
              {es ? '¿Eres nuevo?' : 'New here?'}{' '}
              <Link
                href={signupUrlWithIntent(callbackUrl)}
                className="font-medium underline-offset-2 hover:underline"
                style={{ color: 'var(--accent)' }}
                data-testid="invite-accept-signup-link"
              >
                {es ? 'Crea una cuenta' : 'Create an account'}
              </Link>
            </p>
          </div>
        )}

        <p className="mt-6 text-center">
          <Link href="/" className="text-sm" style={{ color: 'var(--muted)' }}>
            Back to AllFantasy
          </Link>
        </p>
      </div>
    </div>
  )
}
